-- Phase 1C additive expansion, reviewed 2026-11-21. Explicit migrate command only.
-- Phase 1A/1B tables and probe contracts remain unchanged.
CREATE TABLE cart_carts (
  id uuid PRIMARY KEY, owner_key text NOT NULL UNIQUE,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  expires_at timestamptz NOT NULL,
  merged_into uuid REFERENCES cart_carts(id) ON DELETE RESTRICT,
  CHECK (owner_key ~ '^(guest:[a-f0-9]{64}|user:.+)$'), CHECK (id <> merged_into)
);
CREATE INDEX cart_carts_expiry ON cart_carts(expires_at);
CREATE TABLE cart_items (
  cart_id uuid NOT NULL REFERENCES cart_carts(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES catalog_variants(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY(cart_id,variant_id)
);

CREATE TABLE promotions_coupons (
  id uuid PRIMARY KEY, code text NOT NULL UNIQUE CHECK (code = upper(code)),
  kind text NOT NULL CHECK (kind IN ('fixed','percentage')),
  value integer NOT NULL CHECK (value > 0), cap_paise integer CHECK (cap_paise >= 0),
  min_subtotal_paise integer NOT NULL DEFAULT 0 CHECK (min_subtotal_paise >= 0),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  max_uses integer NOT NULL CHECK (max_uses > 0),
  per_owner_limit integer NOT NULL CHECK (per_owner_limit > 0),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= max_uses),
  CHECK (kind <> 'percentage' OR value <= 10000)
);
-- The order foreign key is added after orders_orders is declared below.
CREATE TABLE promotions_claims (
  order_id uuid PRIMARY KEY, coupon_id uuid NOT NULL REFERENCES promotions_coupons(id),
  owner_key text NOT NULL, status text NOT NULL CHECK (status IN ('held','consumed','released'))
);
CREATE INDEX promotions_claims_owner ON promotions_claims(coupon_id,owner_key,status);

CREATE TABLE orders_orders (
  id uuid PRIMARY KEY, owner_key text NOT NULL, user_id text REFERENCES identity_users(id),
  idempotency_owner_key text NOT NULL, idempotency_key text NOT NULL, request_hash text NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
  payment_method text NOT NULL CHECK (payment_method IN ('cod','mock')),
  payment_status text NOT NULL CHECK (payment_status IN ('cod_pending','pending','paid','failed','expired','cancelled')),
  fulfillment_status text NOT NULL CHECK (fulfillment_status IN ('pending','cancelled')),
  reservation_expires_at timestamptz,
  address jsonb NOT NULL CHECK (jsonb_typeof(address)='object'),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 30),
  totals jsonb NOT NULL CHECK (jsonb_typeof(totals)='object' AND totals->>'currency'='INR'),
  coupon_code text, shipping_label text NOT NULL, tax_policy text NOT NULL,
  version integer NOT NULL CHECK (version>0),
  UNIQUE(idempotency_owner_key,idempotency_key),
  CHECK ((payment_method='cod' AND payment_status IN ('cod_pending','cancelled')) OR (payment_method='mock' AND payment_status<>'cod_pending')),
  CHECK ((payment_status IN ('failed','expired','cancelled')) = (fulfillment_status='cancelled')),
  CHECK ((payment_status='pending') = (reservation_expires_at IS NOT NULL))
);
CREATE INDEX orders_owner ON orders_orders(owner_key,created_at);
CREATE INDEX orders_expiry ON orders_orders(reservation_expires_at) WHERE payment_status='pending';
ALTER TABLE promotions_claims ADD CONSTRAINT promotions_claim_order_fk FOREIGN KEY(order_id) REFERENCES orders_orders(id);
CREATE TABLE orders_events (
  id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders_orders(id), version integer NOT NULL,
  type text NOT NULL, created_at timestamptz NOT NULL, actor text NOT NULL, payload jsonb NOT NULL,
  UNIQUE(order_id,version)
);
CREATE TABLE orders_outbox (
  id uuid PRIMARY KEY REFERENCES orders_events(id), order_id uuid NOT NULL REFERENCES orders_orders(id),
  type text NOT NULL, created_at timestamptz NOT NULL, payload jsonb NOT NULL, delivered_at timestamptz
);
CREATE INDEX orders_outbox_pending ON orders_outbox(created_at) WHERE delivered_at IS NULL;
CREATE TABLE orders_commands (
  id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders_orders(id), key text NOT NULL,
  request_hash text NOT NULL, result jsonb NOT NULL, UNIQUE(order_id,key)
);
CREATE FUNCTION purchase_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.address IS DISTINCT FROM OLD.address OR NEW.lines IS DISTINCT FROM OLD.lines
    OR NEW.totals IS DISTINCT FROM OLD.totals OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR NEW.coupon_code IS DISTINCT FROM OLD.coupon_code OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.shipping_label IS DISTINCT FROM OLD.shipping_label OR NEW.tax_policy IS DISTINCT FROM OLD.tax_policy
    OR NEW.idempotency_owner_key IS DISTINCT FROM OLD.idempotency_owner_key
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
    RAISE EXCEPTION 'Order purchase snapshots are immutable';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER orders_snapshot_immutable BEFORE UPDATE ON orders_orders FOR EACH ROW EXECUTE FUNCTION purchase_snapshot_guard();

CREATE TABLE inventory_balances (
  variant_id uuid PRIMARY KEY REFERENCES catalog_variants(id), lock_key text NOT NULL UNIQUE,
  tracked boolean NOT NULL, on_hand integer NOT NULL DEFAULT 0, reserved integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 0 CHECK (version>=0),
  CHECK (on_hand>=0 AND reserved>=0 AND reserved<=on_hand)
);
CREATE TABLE inventory_lots (
  id uuid PRIMARY KEY, variant_id uuid NOT NULL REFERENCES inventory_balances(variant_id),
  batch_code text NOT NULL, expires_at timestamptz NOT NULL, sellable boolean NOT NULL DEFAULT true,
  on_hand integer NOT NULL DEFAULT 0, reserved integer NOT NULL DEFAULT 0,
  CHECK (on_hand>=0 AND reserved>=0 AND reserved<=on_hand), UNIQUE(variant_id,batch_code)
);
CREATE INDEX inventory_lots_eligible ON inventory_lots(variant_id,expires_at,id) WHERE sellable;
CREATE TABLE inventory_reservations (
  order_id uuid NOT NULL REFERENCES orders_orders(id), variant_id uuid NOT NULL REFERENCES inventory_balances(variant_id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99), status text NOT NULL CHECK (status IN ('held','released')),
  allocations jsonb NOT NULL CHECK (jsonb_typeof(allocations)='array'), PRIMARY KEY(order_id,variant_id)
);
CREATE TABLE inventory_movements (
  id uuid PRIMARY KEY, variant_id uuid NOT NULL REFERENCES inventory_balances(variant_id),
  reference text NOT NULL UNIQUE, request_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('receipt','reserve','release')), on_hand_delta integer NOT NULL,
  reserved_delta integer NOT NULL, created_at timestamptz NOT NULL
);

CREATE TABLE payments_attempts (
  id uuid PRIMARY KEY, order_id uuid NOT NULL UNIQUE REFERENCES orders_orders(id), provider_id text UNIQUE,
  amount_paise integer NOT NULL CHECK (amount_paise>=0), currency text NOT NULL CHECK (currency='INR'),
  scenario text NOT NULL CHECK (scenario IN ('success','failure','delay')),
  status text NOT NULL CHECK (status IN ('pending','succeeded','failed','cancelled')),
  next_check_at timestamptz NOT NULL, failures integer NOT NULL DEFAULT 0 CHECK (failures>=0)
);
CREATE INDEX payments_due ON payments_attempts(next_check_at,id) WHERE status='pending';
CREATE TABLE payments_inbox (
  event_id text PRIMARY KEY, attempt_id uuid NOT NULL REFERENCES payments_attempts(id),
  payload_hash text NOT NULL, received_at timestamptz NOT NULL
);
-- Independent simulator ledger: intentionally no app-attempt FK, like a remote provider.
CREATE TABLE integrations_mock_payments (
  attempt_id uuid PRIMARY KEY, provider_id text NOT NULL UNIQUE,
  amount_paise integer NOT NULL CHECK (amount_paise>=0), currency text NOT NULL CHECK (currency='INR'),
  scenario text NOT NULL CHECK (scenario IN ('success','failure','delay')),
  status text NOT NULL CHECK (status IN ('pending','succeeded','failed','cancelled')), settle_at timestamptz NOT NULL
);

CREATE FUNCTION purchase_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Purchase audit records are append-only'; END; $$;
CREATE TRIGGER orders_events_append_only BEFORE UPDATE OR DELETE ON orders_events FOR EACH ROW EXECUTE FUNCTION purchase_append_only_guard();
CREATE TRIGGER inventory_movements_append_only BEFORE UPDATE OR DELETE ON inventory_movements FOR EACH ROW EXECUTE FUNCTION purchase_append_only_guard();
CREATE TRIGGER payments_inbox_append_only BEFORE UPDATE OR DELETE ON payments_inbox FOR EACH ROW EXECUTE FUNCTION purchase_append_only_guard();
CREATE TRIGGER orders_commands_append_only BEFORE UPDATE OR DELETE ON orders_commands FOR EACH ROW EXECUTE FUNCTION purchase_append_only_guard();
