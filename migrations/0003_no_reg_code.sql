-- 登録コードをなくす。最初にタッチした人が持ち主になり、間違いは管理画面で持ち主を外して直す
ALTER TABLE keychains DROP COLUMN reg_code;
ALTER TABLE keychains DROP COLUMN code_fails;
ALTER TABLE keychains DROP COLUMN code_fail_at;
