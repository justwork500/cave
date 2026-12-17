-- What a token may do: read (look only), control (look, send device commands, run things) or full (all its owner can do).
ALTER TABLE api_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'full';
