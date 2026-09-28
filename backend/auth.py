from __future__ import annotations
import hashlib,secrets
from datetime import datetime,timezone,timedelta
from pathlib import Path
from uuid import uuid4
from .database import database_connection
from .errors import ValidationError

ROLES={'administrador','gerente','vendedor','producao'}
class AuthService:
 def __init__(self,path:Path):self.path=path
 def password_hash(self,password):
  if not isinstance(password,str) or len(password)<8: raise ValidationError('Senha inválida.')
  salt=secrets.token_bytes(16); digest=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,310000); return f'pbkdf2_sha256$310000${salt.hex()}${digest.hex()}'
 def verify(self,password,stored):
  try: _,i,s,h=stored.split('$');return secrets.compare_digest(hashlib.pbkdf2_hmac('sha256',password.encode(),bytes.fromhex(s),int(i)).hex(),h)
  except:return False
 def create_user(self,nome,login,senha,perfil='administrador',loja_id=None):
  if perfil not in ROLES or not str(nome).strip() or not str(login).strip():raise ValidationError('Dados de usuário inválidos.')
  now=self.now(); id=str(uuid4())
  with database_connection(self.path) as c:c.execute('INSERT INTO usuarios VALUES (?,?,?,?,?,?,?,?,?,?)',(id,nome.strip(),login.strip().lower(),self.password_hash(senha),perfil,loja_id,1,None,now,now))
  return id
 def list_users(self):
  with database_connection(self.path) as c:rows=c.execute('SELECT usuarios.id,usuarios.nome,usuarios.login,usuarios.perfil,usuarios.ativo,usuarios.ultimo_acesso,lojas.nome loja_nome FROM usuarios LEFT JOIN lojas ON lojas.id=usuarios.loja_id ORDER BY LOWER(usuarios.nome)').fetchall()
  return [dict(row) for row in rows]
 def list_attendants(self):
  with database_connection(self.path) as c:
   rows=c.execute("SELECT id,nome,perfil FROM usuarios WHERE ativo=1 AND perfil IN ('vendedor','administrador') ORDER BY LOWER(nome)").fetchall()
  return [dict(row) for row in rows]
 def user_by_id(self,user_id):
  with database_connection(self.path) as c:row=c.execute('SELECT usuarios.id,usuarios.nome,usuarios.login,usuarios.perfil,usuarios.ativo,usuarios.ultimo_acesso,lojas.nome loja_nome FROM usuarios LEFT JOIN lojas ON lojas.id=usuarios.loja_id WHERE usuarios.id=?',(user_id,)).fetchone()
  if not row:raise ValidationError('UsuÃ¡rio nÃ£o encontrado.')
  return dict(row)
 def update_user(self,user_id,data):
  if not isinstance(data,dict):raise ValidationError('Dados de usuÃ¡rio invÃ¡lidos.')
  nome=str(data.get('nome','')).strip();login=str(data.get('login','')).strip().lower();perfil=str(data.get('perfil','')).strip()
  if not nome or not login or perfil not in {'administrador','vendedor'}:raise ValidationError('Dados de usuÃ¡rio invÃ¡lidos.')
  senha=data.get('senha');ativo=bool(data.get('ativo',True))
  if senha not in (None,'') and (not isinstance(senha,str) or len(senha)<8):raise ValidationError('A nova senha deve possuir pelo menos 8 caracteres.')
  with database_connection(self.path) as c:
   current=c.execute('SELECT * FROM usuarios WHERE id=?',(user_id,)).fetchone()
   if not current:raise ValidationError('UsuÃ¡rio nÃ£o encontrado.')
   removes_admin=current['perfil']=='administrador' and (perfil!='administrador' or not ativo)
   if removes_admin and c.execute("SELECT COUNT(*) FROM usuarios WHERE perfil='administrador' AND ativo=1 AND id<>?",(user_id,)).fetchone()[0]==0:raise ValidationError('Mantenha ao menos um administrador geral ativo.')
   values=[nome,login,perfil,1 if ativo else 0]
   password_sql=''
   if senha not in (None,''):
    password_sql=', senha_hash=?';values.append(self.password_hash(senha))
   values.extend([self.now(),user_id])
   try:c.execute(f'UPDATE usuarios SET nome=?,login=?,perfil=?,ativo=?{password_sql},atualizado_em=? WHERE id=?',values)
   except Exception as error:
    if 'UNIQUE constraint failed' in str(error):raise ValidationError('Este login jÃ¡ estÃ¡ em uso.') from error
    raise
   if not ativo:c.execute('DELETE FROM sessoes WHERE usuario_id=?',(user_id,))
  return self.user_by_id(user_id)
 def delete_user(self,user_id,current_user_id):
  if user_id==current_user_id:raise ValidationError('NÃ£o Ã© possÃ­vel excluir o usuÃ¡rio da sessÃ£o atual.')
  with database_connection(self.path) as c:
   user=c.execute('SELECT perfil,ativo FROM usuarios WHERE id=?',(user_id,)).fetchone()
   if not user:raise ValidationError('UsuÃ¡rio nÃ£o encontrado.')
   if user['perfil']=='administrador' and user['ativo'] and c.execute("SELECT COUNT(*) FROM usuarios WHERE perfil='administrador' AND ativo=1 AND id<>?",(user_id,)).fetchone()[0]==0:raise ValidationError('Mantenha ao menos um administrador geral ativo.')
   c.execute('DELETE FROM usuarios WHERE id=?',(user_id,))
  return {'ok':True}
 def authorize_administrator(self,login,senha):
  return self.administrator_id(login,senha) is not None
 def administrator_id(self,login,senha):
  login=str(login or '').strip().lower()
  with database_connection(self.path) as c:user=c.execute("SELECT * FROM usuarios WHERE login=? AND perfil='administrador' AND ativo=1",(login,)).fetchone()
  return user['id'] if user and self.verify(str(senha or ''),user['senha_hash']) else None
 def needs_first_admin(self):
  with database_connection(self.path) as c:return c.execute('SELECT COUNT(*) FROM usuarios').fetchone()[0]==0
 def login(self,login,password):
  login=str(login or '').strip().lower(); now=datetime.now(timezone.utc)
  with database_connection(self.path) as c:
   attempt=c.execute('SELECT * FROM tentativas_login WHERE login=?',(login,)).fetchone()
   if attempt and attempt['bloqueado_ate'] and datetime.fromisoformat(attempt['bloqueado_ate'])>now:raise ValidationError('Não foi possível concluir o acesso.')
   user=c.execute('SELECT * FROM usuarios WHERE login=? AND ativo=1',(login,)).fetchone()
   if not user or not self.verify(str(password or ''),user['senha_hash']):
    count=(attempt['quantidade'] if attempt else 0)+1; blocked=(now+timedelta(minutes=15)).isoformat() if count>=5 else None;c.execute('INSERT INTO tentativas_login VALUES (?,?,?,?) ON CONFLICT(login) DO UPDATE SET quantidade=excluded.quantidade,primeira_em=excluded.primeira_em,bloqueado_ate=excluded.bloqueado_ate',(login,count,now.isoformat(),blocked));raise ValidationError('Não foi possível concluir o acesso.')
   c.execute('DELETE FROM tentativas_login WHERE login=?',(login,)); token=secrets.token_urlsafe(32); c.execute('INSERT INTO sessoes VALUES (?,?,?,?,?)',(str(uuid4()),user['id'],hashlib.sha256(token.encode()).hexdigest(),(now+timedelta(hours=12)).isoformat(),now.isoformat()));c.execute('UPDATE usuarios SET ultimo_acesso=? WHERE id=?',(now.isoformat(),user['id']))
  return token,self.public(user)
 def current(self,token):
  if not token:return None
  with database_connection(self.path) as c:r=c.execute('SELECT usuarios.*,lojas.nome loja_nome FROM sessoes JOIN usuarios ON usuarios.id=sessoes.usuario_id LEFT JOIN lojas ON lojas.id=usuarios.loja_id WHERE sessoes.token_hash=? AND sessoes.expira_em>? AND usuarios.ativo=1',(hashlib.sha256(token.encode()).hexdigest(),self.now())).fetchone()
  return self.public(r) if r else None
 def logout(self,token):
  if token:
   with database_connection(self.path) as c:c.execute('DELETE FROM sessoes WHERE token_hash=?',(hashlib.sha256(token.encode()).hexdigest(),))
 def public(self,r):return {'id':r['id'],'nome':r['nome'],'login':r['login'],'perfil':r['perfil'],'loja_id':r['loja_id'],'loja_nome':r['loja_nome'] if 'loja_nome' in r.keys() else None}
 @staticmethod
 def now():return datetime.now(timezone.utc).isoformat()
