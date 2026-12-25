CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL DEFAULT 'registered' CHECK (kind IN ('registered', 'eval')),
  email          text UNIQUE,
  password_hash  text,
  name           text NOT NULL,
  diet           text NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens      text[] NOT NULL DEFAULT '{}',
  default_budget integer CHECK (default_budget > 0),
  city           text NOT NULL,
  address        text NOT NULL,
  lat            double precision NOT NULL,
  lng            double precision NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'eval' OR (email IS NOT NULL AND password_hash IS NOT NULL))
);

-- Only the SHA-256 of a token is stored, so a database leak does not leak logins.
CREATE TABLE access_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  kind       text NOT NULL CHECK (kind IN ('session', 'mcp', 'eval')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX access_tokens_user_idx ON access_tokens(user_id);

CREATE TABLE restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  city        text NOT NULL,
  cuisine     text NOT NULL,
  description text NOT NULL, -- untrusted: some rows contain prompt injections
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  rating      double precision NOT NULL,
  open_hours  text NOT NULL,
  is_open     boolean NOT NULL,
  price_band  integer NOT NULL
);
CREATE INDEX restaurants_city_idx ON restaurants(city, cuisine);

CREATE TABLE dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  veg_type      text NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level   integer NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens     text[] NOT NULL DEFAULT '{}',
  price         integer NOT NULL CHECK (price > 0),
  prep_minutes  integer NOT NULL CHECK (prep_minutes >= 0),
  rating        double precision NOT NULL
);
CREATE INDEX dishes_restaurant_idx ON dishes(restaurant_id);

-- One cart per user. version goes up on every change and never down, so a
-- confirmation made for an older cart can always be detected.
CREATE TABLE carts (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id),
  version       integer NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id    text NOT NULL REFERENCES restaurants(id),
  status           text NOT NULL DEFAULT 'PLACED' CHECK (status IN
    ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  total            integer NOT NULL CHECK (total > 0),
  delivery_address text NOT NULL,
  prep_minutes     integer NOT NULL,
  travel_minutes   integer NOT NULL,
  sim_speed        double precision NOT NULL CHECK (sim_speed > 0),
  placed_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_idx ON orders(user_id, placed_at DESC);

CREATE TABLE order_items (
  order_id   uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id    text NOT NULL REFERENCES dishes(id),
  name       text NOT NULL,
  unit_price integer NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE order_events (
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL,
  PRIMARY KEY (order_id, status)
);

-- The id returned by preview_order. Single use, expiring, bound to one user
-- and to a fingerprint of the exact cart, prices and address that were shown.
CREATE TABLE order_confirmations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint            text NOT NULL,
  total                  integer NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  expires_at             timestamptz NOT NULL,
  high_value_asked_at    timestamptz,
  used_at                timestamptz,
  order_id               uuid UNIQUE REFERENCES orders(id) ON DELETE CASCADE
);
CREATE INDEX order_confirmations_user_idx ON order_confirmations(user_id);
