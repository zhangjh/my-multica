-- Restore Google Gemini CLI as a first-party protocol family. NOT VALID
-- preserves historical-row tolerance while enforcing the expanded whitelist
-- for new rows (reverses migration 126 which dropped gemini from the CHECK).
--
-- This migration now runs after the whole upstream chain, and 583/593/610/652/
-- 656 added muse, devin, zcode, droid and amp in the meantime. The whitelist
-- below is 656's list plus gemini: rebuilding the constraint from an older
-- snapshot would silently drop those newer families.
ALTER TABLE runtime_profile DROP CONSTRAINT IF EXISTS runtime_profile_protocol_family_check;

ALTER TABLE runtime_profile ADD CONSTRAINT runtime_profile_protocol_family_check
    CHECK (protocol_family IN (
        'claude',
        'codebuddy',
        'codex',
        'copilot',
        'opencode',
        'codearts',
        'openclaw',
        'hermes',
        'pi',
        'cursor',
        'kimi',
        'reasonix',
        'dsh',
        'kiro',
        'antigravity',
        'qoder',
        'qoderclicn',
        'traecli',
        'deveco',
        'grok',
        'qwen',
        'qwenpaw',
        'mcode',
        'gemini',
        'muse',
        'dim',
        'zeroclaw',
        'devin',
        'zcode',
        'droid',
        'amp'
    )) NOT VALID;
