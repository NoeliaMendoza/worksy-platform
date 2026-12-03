def pytest_addoption(parser):
    parser.addoption("--live-laya", action="store_true", help="Probar con los pesos del servidor Laya configurado")
    parser.addoption("--live-jev", action="store_true", help="Autorizar una petición de pago a TypeSafe con texto ficticio")
