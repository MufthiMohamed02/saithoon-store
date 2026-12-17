-- Phase 1D expansion. Deploy compatible readers before enabling fulfillment writes.
-- No existing data is removed; applied 0001/0002 remain immutable.
ALTER TABLE orders_orders DROP CONSTRAINT orders_orders_fulfillment_status_check;
ALTER TABLE orders_orders ADD CONSTRAINT orders_fulfillment_status_v2
  CHECK (fulfillment_status IN ('pending','packed','shipped','delivered','cancelled'));
-- Locate the original unnamed payment-method/status compatibility check by its definition.
DO $$ DECLARE constraint_name text; BEGIN
  SELECT conname INTO STRICT constraint_name FROM pg_constraint
    WHERE conrelid='orders_orders'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%payment_method%payment_status%';
  EXECUTE format('ALTER TABLE orders_orders DROP CONSTRAINT %I', constraint_name);
END $$;
ALTER TABLE orders_orders ADD CONSTRAINT orders_method_status_v2
  CHECK ((payment_method='cod' AND payment_status IN ('cod_pending','paid','cancelled'))
    OR (payment_method='mock' AND payment_status<>'cod_pending'));
ALTER TABLE orders_orders ADD CONSTRAINT orders_fulfillment_payment_guard
  CHECK ((fulfillment_status NOT IN ('packed','shipped','delivered') OR payment_status IN ('cod_pending','paid'))
    AND (fulfillment_status<>'delivered' OR payment_status='paid'));
CREATE INDEX orders_fulfillment_created ON orders_orders(fulfillment_status,created_at DESC,id DESC);
CREATE INDEX orders_owner_created_id ON orders_orders(owner_key,created_at DESC,id DESC);

ALTER TABLE inventory_reservations DROP CONSTRAINT inventory_reservations_status_check;
ALTER TABLE inventory_reservations ADD CONSTRAINT inventory_reservation_status_v2 CHECK (status IN ('held','released','shipped'));
ALTER TABLE inventory_movements DROP CONSTRAINT inventory_movements_kind_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movement_kind_v2 CHECK (kind IN ('receipt','reserve','release','ship','adjustment','lot_status'));
ALTER TABLE inventory_movements ADD COLUMN actor text NOT NULL DEFAULT 'system';
ALTER TABLE inventory_movements ADD COLUMN reason text NOT NULL DEFAULT '';
ALTER TABLE inventory_movements ADD COLUMN lot_id uuid REFERENCES inventory_lots(id);
CREATE INDEX inventory_movement_history ON inventory_movements(variant_id,created_at DESC,id DESC);

ALTER TABLE orders_outbox ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0);
ALTER TABLE orders_outbox ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE orders_outbox ADD COLUMN lease_token uuid;
ALTER TABLE orders_outbox ADD COLUMN leased_until timestamptz;
ALTER TABLE orders_outbox ADD COLUMN last_error text;
CREATE INDEX orders_outbox_due ON orders_outbox(next_attempt_at,created_at,id) WHERE delivered_at IS NULL;
