const byId = (id) => document.getElementById(id);

const state = {
  user: null,
  records: [],
  patients: [],
  doctors: [],
  audit: [],
  toastTimer: null
};

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

async function api(path, options = {}) {
  const request = { ...options, credentials: 'same-origin' };
  request.headers = { Accept: 'application/json', ...(options.headers || {}) };

  if (options.body && typeof options.body !== 'string') {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, request);
  let data = null;
  if (response.status !== 204) {
    data = await response.json().catch(() => ({ error: 'Resposta inesperada do servidor' }));
  }

  if (!response.ok) {
    const error = new Error(data?.error || 'Não foi possível concluir a operação');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function setBusy(button, busy, busyLabel) {
  if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.innerHTML;
  button.disabled = busy;
  button.innerHTML = busy ? busyLabel : button.dataset.defaultLabel;
}

function showFieldError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function showToast(message, type = 'success') {
  const toast = byId('toast');
  window.clearTimeout(state.toastTimer);
  toast.textContent = message;
  toast.classList.toggle('error', type === 'error');
  toast.hidden = false;
  state.toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

function firstName(name) {
  return name.trim().split(/\s+/)[0];
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('');
}

function showAuth() {
  state.user = null;
  state.records = [];
  state.patients = [];
  state.doctors = [];
  state.audit = [];
  byId('dashboardView').hidden = true;
  byId('authView').hidden = false;
}

function switchAuthMode(mode) {
  const login = mode === 'login';
  byId('loginForm').hidden = !login;
  byId('registerForm').hidden = login;
  byId('loginTab').classList.toggle('active', login);
  byId('registerTab').classList.toggle('active', !login);
  byId('loginTab').setAttribute('aria-selected', String(login));
  byId('registerTab').setAttribute('aria-selected', String(!login));
  byId('authTitle').textContent = login ? 'Boas-vindas' : 'Crie seu acesso';
  byId('authSubtitle').textContent = login
    ? 'Entre para acessar seu espaço de cuidado.'
    : 'Comece com dados fictícios e segurança real.';
  showFieldError(byId('loginError'), '');
  showFieldError(byId('registerError'), '');
}

function renderRoleState() {
  const isDoctor = state.user.role === 'doctor';
  const isAdmin = state.user.role === 'admin';
  const mfaReady = state.user.mfaEnabled;

  byId('userFirstName').textContent = firstName(state.user.name);
  byId('roleBadge').textContent = isAdmin
    ? 'Administração'
    : (isDoctor ? 'Profissional médico' : 'Paciente');
  byId('dashboardSubtitle').textContent = isAdmin
    ? 'Aprove profissionais e acompanhe eventos de segurança sem acessar dados clínicos.'
    : (isDoctor
      ? 'Crie e acompanhe registros clínicos fictícios com segurança.'
      : 'Seus registros fictícios ficam cifrados e acessíveis somente a quem deve.');
  byId('recordsTitle').textContent = isDoctor ? 'Prontuários criados por você' : 'Meus prontuários';
  byId('emptyRecordsText').textContent = isDoctor
    ? 'Crie o primeiro registro clínico fictício no formulário acima.'
    : 'Quando um profissional criar um registro para você, ele aparecerá aqui.';

  byId('mfaPanel').hidden = !isDoctor || mfaReady;
  byId('doctorWorkspace').hidden = !isDoctor || !mfaReady;
  byId('patientWelcome').hidden = isDoctor || isAdmin;
  byId('recordsSection').hidden = isAdmin || (isDoctor && !mfaReady);
  byId('adminWorkspace').hidden = !isAdmin;
  byId('statsGrid').hidden = isAdmin;
  byId('sessionStatus').textContent = isDoctor
    ? (mfaReady ? 'MFA ativa' : 'Limitada')
    : 'Ativa';
}

async function enterDashboard(user) {
  state.user = user;
  byId('authView').hidden = true;
  byId('dashboardView').hidden = false;
  byId('loginForm').reset();
  byId('loginTotp').value = '';
  byId('totpField').hidden = true;
  renderRoleState();
  await loadDashboard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function loadDashboard() {
  if (!state.user) return;

  if (state.user.role === 'admin') {
    try {
      const [doctorsData, auditData] = await Promise.all([
        api('/api/admin/doctors?status=pending'),
        api('/api/admin/audit?limit=30')
      ]);
      state.doctors = doctorsData.items;
      state.audit = auditData.items;
      renderAdmin();
    } catch (error) {
      handleSessionError(error);
    }
    return;
  }

  if (state.user.role === 'doctor' && !state.user.mfaEnabled) {
    state.records = [];
    state.patients = [];
    byId('recordsCount').textContent = '0';
    return;
  }

  try {
    if (state.user.role === 'doctor') {
      const [patientsData, recordsData] = await Promise.all([
        api('/api/patients'),
        api('/api/records')
      ]);
      state.patients = patientsData.items;
      state.records = recordsData.items;
      renderPatients();
    } else {
      const recordsData = await api('/api/records');
      state.records = recordsData.items;
    }
    renderRecords();
  } catch (error) {
    handleSessionError(error);
  }
}

function renderAdmin() {
  const doctorsList = byId('pendingDoctorsList');
  doctorsList.replaceChildren();
  byId('emptyDoctors').hidden = state.doctors.length > 0;

  for (const doctor of state.doctors) {
    const row = document.createElement('article');
    row.className = 'approval-row';
    const identity = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = doctor.name;
    const email = document.createElement('span');
    email.textContent = doctor.email;
    identity.append(name, email);

    const actions = document.createElement('div');
    actions.className = 'approval-actions';
    const approve = document.createElement('button');
    approve.type = 'button';
    approve.className = 'primary-button compact';
    approve.dataset.adminAction = 'approve';
    approve.dataset.doctorId = doctor.id;
    approve.textContent = 'Aprovar';
    const reject = document.createElement('button');
    reject.type = 'button';
    reject.className = 'secondary-button compact';
    reject.dataset.adminAction = 'reject';
    reject.dataset.doctorId = doctor.id;
    reject.textContent = 'Rejeitar';
    actions.append(approve, reject);
    row.append(identity, actions);
    doctorsList.append(row);
  }

  const auditList = byId('auditList');
  auditList.replaceChildren();
  for (const event of state.audit) {
    const row = document.createElement('article');
    row.className = 'audit-row';
    const action = document.createElement('strong');
    action.textContent = event.action;
    const detail = document.createElement('span');
    detail.textContent = event.outcome + ' · ' + dateFormatter.format(new Date(event.createdAt));
    row.append(action, detail);
    auditList.append(row);
  }
}

function renderPatients() {
  const select = byId('patientSelect');
  select.replaceChildren(new Option('Selecione um paciente', ''));

  for (const patient of state.patients) {
    select.add(new Option(patient.name + ' · ' + patient.email, patient.id));
  }

  const empty = state.patients.length === 0;
  byId('noPatientsHint').hidden = !empty;
  select.disabled = empty;
  byId('recordForm').querySelector('button[type="submit"]').disabled = empty;
}

function renderRecords() {
  const list = byId('recordsList');
  list.replaceChildren();
  byId('recordsCount').textContent = String(state.records.length);
  byId('emptyRecords').hidden = state.records.length > 0;

  for (const record of state.records) {
    const counterpart = state.user.role === 'doctor' ? record.patientName : record.doctorName;
    const caption = state.user.role === 'doctor'
      ? 'Paciente · registro cifrado'
      : 'Profissional responsável';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'record-row';
    button.setAttribute('aria-label', 'Abrir prontuário de ' + counterpart);

    const avatar = document.createElement('span');
    avatar.className = 'record-avatar';
    avatar.textContent = initials(counterpart);

    const main = document.createElement('span');
    main.className = 'record-main';
    const name = document.createElement('strong');
    name.textContent = counterpart;
    const detail = document.createElement('span');
    detail.textContent = caption;
    main.append(name, detail);

    const date = document.createElement('span');
    date.className = 'record-date';
    date.textContent = dateFormatter.format(new Date(record.createdAt));

    const arrow = document.createElement('span');
    arrow.className = 'record-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '\u2192';

    button.append(avatar, main, date, arrow);
    button.addEventListener('click', () => openRecord(record.id));
    list.append(button);
  }
}

async function openRecord(id) {
  try {
    const record = await api('/api/records/' + encodeURIComponent(id));
    byId('dialogTitle').textContent = 'Registro de ' + record.patientName;
    byId('dialogPatient').textContent = record.patientName;
    byId('dialogDoctor').textContent = record.doctorName;
    byId('dialogDate').textContent = dateFormatter.format(new Date(record.createdAt));
    byId('dialogText').textContent = record.text;
    byId('recordDialog').showModal();
  } catch (error) {
    handleSessionError(error);
  }
}

function handleSessionError(error) {
  if (error.status === 401) {
    showAuth();
    switchAuthMode('login');
    showToast('Sua sessão terminou. Entre novamente para continuar.', 'error');
    return;
  }
  showToast(error.message, 'error');
}

byId('loginTab').addEventListener('click', () => switchAuthMode('login'));
byId('registerTab').addEventListener('click', () => switchAuthMode('register'));

for (const button of document.querySelectorAll('[data-toggle-password]')) {
  button.addEventListener('click', () => {
    const input = byId(button.dataset.togglePassword);
    const revealing = input.type === 'password';
    input.type = revealing ? 'text' : 'password';
    button.textContent = revealing ? 'Ocultar' : 'Mostrar';
    button.setAttribute('aria-label', revealing ? 'Ocultar senha' : 'Mostrar senha');
  });
}

for (const input of [byId('loginTotp'), byId('confirmTotp')]) {
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
  });
}

byId('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const payload = {
    email: byId('loginEmail').value.trim(),
    password: byId('loginPassword').value,
    totp: byId('loginTotp').value
  };

  showFieldError(byId('loginError'), '');
  setBusy(button, true, 'Verificando…');

  try {
    const data = await api('/api/auth/login', { method: 'POST', body: payload });
    await enterDashboard(data.user);
    showToast('Acesso confirmado. Bem-vindo(a) ao MedSeguro.');
  } catch (error) {
    if (error.data?.mfaRequired) {
      byId('totpField').hidden = false;
      byId('loginTotp').required = true;
      byId('loginTotp').focus();
    }
    showFieldError(byId('loginError'), error.message);
  } finally {
    setBusy(button, false, '');
  }
});

byId('registerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const role = form.querySelector('input[name="role"]:checked').value;
  const email = byId('registerEmail').value.trim();
  const payload = {
    name: byId('registerName').value.trim(),
    email,
    password: byId('registerPassword').value,
    role
  };

  showFieldError(byId('registerError'), '');
  setBusy(button, true, 'Protegendo sua senha…');

  try {
    const data = await api('/api/auth/register', { method: 'POST', body: payload });
    form.reset();
    switchAuthMode('login');
    byId('loginEmail').value = email;
    byId('loginPassword').focus();
    showToast(data.doctorStatus === 'pending'
      ? 'Cadastro médico enviado para aprovação. Você poderá entrar após a liberação.'
      : 'Conta criada. Agora entre com sua senha.');
  } catch (error) {
    showFieldError(byId('registerError'), error.message);
  } finally {
    setBusy(button, false, '');
  }
});

byId('logoutButton').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } finally {
    showAuth();
    switchAuthMode('login');
    showToast('Sessão encerrada com segurança.');
  }
});

byId('startMfaButton').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  setBusy(button, true, 'Gerando segredo…');

  try {
    const data = await api('/api/auth/mfa/setup', { method: 'POST' });
    byId('mfaSecret').textContent = data.secret;
    byId('mfaInstructions').hidden = false;
    button.hidden = true;
    byId('confirmTotp').focus();
  } catch (error) {
    handleSessionError(error);
  } finally {
    setBusy(button, false, '');
  }
});

byId('copySecretButton').addEventListener('click', async () => {
  const secret = byId('mfaSecret').textContent;
  try {
    await navigator.clipboard.writeText(secret);
    showToast('Segredo copiado. Não o compartilhe.');
  } catch {
    showToast('Selecione e copie o segredo manualmente.', 'error');
  }
});

byId('confirmMfaForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  setBusy(button, true, 'Confirmando…');

  try {
    const data = await api('/api/auth/mfa/confirm', {
      method: 'POST',
      body: { totp: byId('confirmTotp').value }
    });
    state.user = data.user;
    byId('confirmMfaForm').reset();
    byId('mfaInstructions').hidden = true;
    byId('startMfaButton').hidden = false;
    renderRoleState();
    await loadDashboard();
    showToast('Segundo fator ativado. Área clínica liberada.');
  } catch (error) {
    handleSessionError(error);
  } finally {
    setBusy(button, false, '');
  }
});

byId('recordText').addEventListener('input', (event) => {
  byId('recordCounter').textContent = event.target.value.length.toLocaleString('pt-BR') + ' / 10.000';
});

byId('recordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  setBusy(button, true, 'Cifrando e salvando…');

  try {
    await api('/api/records', {
      method: 'POST',
      body: {
        patientId: byId('patientSelect').value,
        text: byId('recordText').value
      }
    });
    form.reset();
    byId('recordCounter').textContent = '0 / 10.000';
    await loadDashboard();
    showToast('Prontuário cifrado e salvo com integridade autenticada.');
  } catch (error) {
    handleSessionError(error);
  } finally {
    setBusy(button, false, '');
  }
});

byId('pendingDoctorsList').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-admin-action]');
  if (!button) return;
  setBusy(button, true, button.dataset.adminAction === 'approve' ? 'Aprovando…' : 'Rejeitando…');
  try {
    await api('/api/admin/doctors/' + encodeURIComponent(button.dataset.doctorId) + '/' + button.dataset.adminAction, {
      method: 'POST'
    });
    await loadDashboard();
    showToast(button.dataset.adminAction === 'approve' ? 'Profissional aprovado.' : 'Solicitação rejeitada.');
  } catch (error) {
    handleSessionError(error);
  } finally {
    setBusy(button, false, '');
  }
});

byId('refreshAdminButton').addEventListener('click', async () => {
  await loadDashboard();
  if (state.user) showToast('Painel administrativo atualizado.');
});

byId('refreshRecordsButton').addEventListener('click', async () => {
  await loadDashboard();
  if (state.user) showToast('Histórico atualizado.');
});

byId('closeDialogButton').addEventListener('click', () => byId('recordDialog').close());
byId('recordDialog').addEventListener('click', (event) => {
  if (event.target === byId('recordDialog')) byId('recordDialog').close();
});

async function restoreSession() {
  try {
    const data = await api('/api/auth/me');
    await enterDashboard(data.user);
  } catch {
    showAuth();
  }
}

restoreSession();
