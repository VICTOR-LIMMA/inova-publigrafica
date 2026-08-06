"""Cria o primeiro administrador sem credenciais fixas no código."""
import getpass, os
from backend.config import Settings
from backend.database import initialize
from backend.auth import AuthService

settings=Settings.from_environment(); database=settings.database_url or settings.database_path; initialize(database); auth=AuthService(database)
name=os.getenv('PUBLIGRAF_ADMIN_NOME') or input('Nome: ')
login=os.getenv('PUBLIGRAF_ADMIN_LOGIN') or input('Login: ')
password=os.getenv('PUBLIGRAF_ADMIN_SENHA') or getpass.getpass('Senha: ')
auth.create_user(name,login,password,'administrador')
print('\nAdministrador criado com sucesso.')
print('Agora abra o sistema no navegador.')
input('Pressione Enter para fechar esta janela...')
