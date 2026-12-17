-- Local development only; safe to repeat for an existing volume.
SELECT 'CREATE DATABASE saithoon_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'saithoon_test')\gexec
