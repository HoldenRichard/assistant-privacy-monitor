import db


def test_a_new_clone_starts_with_the_tables_it_needs():
    for table in ("USER", "INTERACTION_LOG", "PRIVACY_FLAGS", "SETTINGS_PROFILE", "APP_METADATA", "USER_APPS"):
        assert db.table_exists(table), table
