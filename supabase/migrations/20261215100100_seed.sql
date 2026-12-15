-- Starting trust per source and prior per event type. Beta weight 4: alpha = 4 x start, beta = 4 x (1 - start).
insert into sources (id, name, starting_trust, alpha, beta, trust, enabled) values
  ('sec_edgar',       'SEC EDGAR filings (8-K, 6-K)',       0.85, 3.4, 0.6, 0.85, true),
  ('globenewswire',   'GlobeNewswire press releases',        0.75, 3.0, 1.0, 0.75, false),
  ('prnewswire',      'PR Newswire press releases',          0.75, 3.0, 1.0, 0.75, false),
  ('businesswire',    'Business Wire press releases',        0.75, 3.0, 1.0, 0.75, false),
  ('alpaca_benzinga', 'Alpaca News API (Benzinga)',          0.60, 2.4, 1.6, 0.60, true);

insert into event_priors (event_type, starting_prior, alpha, beta, prior) values
  ('earnings_beat_and_raise',        1.0, 4.0, 0.0, 1.0),
  ('guidance_raise',                 1.0, 4.0, 0.0, 1.0),
  ('acquisition_target',             1.0, 4.0, 0.0, 1.0),
  ('buyback_large',                  1.0, 4.0, 0.0, 1.0),
  ('special_dividend',               1.0, 4.0, 0.0, 1.0),
  ('fda_approval_or_positive_trial', 1.0, 4.0, 0.0, 1.0),
  ('major_contract',                 1.0, 4.0, 0.0, 1.0),
  ('index_inclusion',                1.0, 4.0, 0.0, 1.0),
  ('analyst_upgrade',                0.8, 3.2, 0.8, 0.8);

-- Fictional families (names and contacts are made up). Shares add up to 100%.
insert into families (name, share_pct, contact_first_name) values
  ('Ramaswamy family',     15, 'Lakshmi'),
  ('Krishnan family',      13, 'Arvind'),
  ('Natarajan family',     11, 'Meena'),
  ('Subramaniam family',   10, 'Karthika'),
  ('Venkatesan family',     9, 'Suresh'),
  ('Balakrishnan family',   8, 'Divya'),
  ('Sundaram family',       7, 'Prakash'),
  ('Palaniswamy family',    6, 'Revathi'),
  ('Rajagopal family',      5, 'Ganesh'),
  ('Chandrasekar family',   4, 'Nithya'),
  ('Murugesan family',      3, 'Senthil'),
  ('Annamalai family',      3, 'Kavitha'),
  ('Thangavel family',      3, 'Ravi'),
  ('Kumaravel family',      3, 'Priya');

insert into config_state (id) values (1);
