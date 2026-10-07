/* Administração de usuários: visível e disponível somente para administradores. */
(function () {
  let me = null;
  const escape = value => {
    const node = document.createElement('div');
    node.textContent = value || '';
    return node.innerHTML;
  };

  function toast(message) {
    document.getElementById('toastMsg').textContent = message;
    const box = document.getElementById('toast');
    box.classList.add('show');
    setTimeout(() => box.classList.remove('show'), 2400);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || 'Não foi possível concluir a operação.');
    return data;
  }

  async function loadUsers() {
    const list = document.getElementById('usersList');
    if (!list) return;
    list.innerHTML = '<div class="loading-state">Carregando usuários...</div>';
    try {
      const users = await request('/api/usuarios');
      list.innerHTML = users.length
        ? users.map(user => `<div class="catalog-item" data-user-id="${escape(user.id)}"><div><strong>${escape(user.nome)}</strong><small>${escape(user.login)} · ${user.perfil === 'administrador' ? 'Administrador geral' : 'Vendedor'}</small></div><div class="catalog-actions"><span class="status-badge ${user.ativo ? 'status-pronto' : 'status-cancelado'}">${user.ativo ? 'Ativo' : 'Inativo'}</span><button class="mini-btn" type="button" data-action="edit">Editar</button><button class="mini-btn danger" type="button" data-action="delete">Excluir</button></div></div>`).join('')
        : '<div class="empty-state">Nenhum usuário cadastrado.</div>';
      list.onclick = event => manageUser(event, users);
    } catch (_) {
      list.innerHTML = '<div class="empty-state">Não foi possível carregar os usuários.</div>';
    }
  }

  function renderEditor(user) {
    const editor = document.getElementById('userEditor');
    if (!editor) return;
    editor.hidden = false;
    editor.innerHTML = `<div class="catalog-head"><div><h2>Editar usuário</h2><p class="dashboard-history-description">Altere os dados de acesso. Deixe a senha em branco para mantê-la.</p></div><button class="mini-btn" type="button" id="cancelUserEdit">Fechar</button></div><form id="editUserForm" class="catalog-form"><div class="field"><label for="editUserName">Nome</label><input id="editUserName" name="nome" required value="${escape(user.nome)}"></div><div class="field"><label for="editUserLogin">Login</label><input id="editUserLogin" name="login" required value="${escape(user.login)}"></div><div class="field"><label for="editUserProfile">Perfil</label><select id="editUserProfile" name="perfil"><option value="vendedor">Atendimento</option><option value="administrador">Administrador geral</option></select></div><div class="field"><label for="editUserPassword">Nova senha</label><input id="editUserPassword" name="senha" type="password" autocomplete="new-password" minlength="8" placeholder="Manter senha atual"></div><div class="field full catalog-switches"><label class="catalog-switch"><input name="ativo" type="checkbox" ${user.ativo ? 'checked' : ''}><span class="catalog-switch-control" aria-hidden="true"></span><span>Usuário ativo</span></label></div><div class="field full"><button class="btn btn-primary" type="submit">Salvar alterações</button></div></form>`;
    const form = document.getElementById('editUserForm');
    form.elements.perfil.value = user.perfil;
    document.getElementById('cancelUserEdit').onclick = () => { editor.hidden = true; editor.innerHTML = ''; };
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      const data = Object.fromEntries(new FormData(form));
      data.ativo = form.elements.ativo.checked;
      try {
        await request(`/api/usuarios/${encodeURIComponent(user.id)}`, { method: 'PUT', body: JSON.stringify(data) });
        toast('Usuário atualizado com sucesso.');
        editor.hidden = true;
        editor.innerHTML = '';
        loadUsers();
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    };
    editor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function manageUser(event, users) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const row = button.closest('[data-user-id]');
    const user = users.find(item => item.id === row?.dataset.userId);
    if (!user) return;
    if (button.dataset.action === 'edit') {
      renderEditor(user);
      return;
    }
    if (!confirm(`Excluir o acesso de ${user.nome}? Esta ação não pode ser desfeita.`)) return;
    request(`/api/usuarios/${encodeURIComponent(user.id)}`, { method: 'DELETE' })
      .then(() => { toast('Usuário excluído com sucesso.'); loadUsers(); })
      .catch(error => toast(error.message));
  }

  function showUsers() {
    if (!me || me.perfil !== 'administrador') { toast('Apenas administradores podem acessar usuários.'); return; }
    document.getElementById('pageTitle').textContent = 'Usuários';
    document.getElementById('pageSubtitle').textContent = 'Gerencie os acessos da equipe';
    document.querySelector('.topbar').hidden = true;
    document.getElementById('documentView').hidden = true;
    const view = document.getElementById('catalogView');
    view.hidden = false;
    view.innerHTML = `<section class="catalog-card"><div class="catalog-head"><div><h2>Usuários</h2><p class="dashboard-history-description">Cadastre acessos para administradores e equipe de atendimento.</p></div></div><form id="userForm" class="catalog-form"><div class="field"><label for="newUserName">Nome</label><input id="newUserName" name="nome" required></div><div class="field"><label for="newUserLogin">Login</label><input id="newUserLogin" name="login" autocomplete="username" required></div><div class="field"><label for="newUserPassword">Senha inicial</label><input id="newUserPassword" name="senha" type="password" autocomplete="new-password" minlength="8" required></div><div class="field"><label for="newUserProfile">Perfil</label><select id="newUserProfile" name="perfil"><option value="vendedor">Atendimento</option><option value="administrador">Administrador geral</option></select></div><div class="field full"><button class="btn btn-primary" type="submit">Cadastrar usuário</button></div></form></section><section class="catalog-card"><div class="catalog-head"><h2>Usuários cadastrados</h2></div><div id="usersList" class="catalog-list"></div></section><section id="userEditor" class="catalog-card" hidden></section>`;
    document.getElementById('userForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await request('/api/usuarios', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
        form.reset();
        toast('Usuário cadastrado com sucesso.');
        loadUsers();
      } catch (error) {
        toast(error.message || 'Não foi possível cadastrar este usuário.');
      } finally {
        button.disabled = false;
      }
    };
    loadUsers();
  }

  async function initialize() {
    try { me = await request('/api/auth/me'); } catch (_) { return; }
    if (me.perfil !== 'administrador') return;
    const navigation = document.querySelector('.sidebar-nav');
    if (!navigation || document.getElementById('usersMenu')) return;
    const button = document.createElement('a');
    button.id = 'usersMenu';
    button.href = '/usuarios';
    button.dataset.tab = 'usuarios';
    button.innerHTML = '<i data-lucide="shield-check"></i><span>Usuários</span>';
    button.onclick = showUsers;
    navigation.append(button);
    window.lucide?.createIcons();
  }

  document.addEventListener('DOMContentLoaded', () => { setTimeout(initialize, 300); setTimeout(initialize, 1000); });
})();
