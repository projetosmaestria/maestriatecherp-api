const crypto = require('crypto');
const c = require('./catalogo');
const { lerListaIps: lerIps } = require('../token_integracao');

/*
 * Regras puras dos Parâmetros da API (sem banco): token, situações de pedido, leitura do pedido da tela e montagem
 * das colunas. Os nomes dos campos da tela ficam aqui; os da tabela, em paraColunas/deColunas.
 */

const ALFABETO = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const parte = () => Array.from({ length: 25 }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('');

/** Token novo como o do desktop (TParametroAPISAX.novoToken): 25 letras/números + "." + 25, com sorteio seguro. */
const novoToken = () => `${parte()}.${parte()}`;

const TOKEN_VALIDO = /^[A-Za-z0-9]{25}\.[A-Za-z0-9]{25}$/;

/** Começo e fim do token, para listas e logs. */
const mascararToken = (t) => {
	const s = String(t || '');
	return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : (s ? '…' : '');
};

/** Só o começo (tokens guardados só com o hash têm o prefixo de 8 caracteres). */
const mascararPrefixo = (prefixo) => (prefixo ? `${String(prefixo).slice(0, 8)}…` : '');

const TIPOS = ['APLICACAO', 'INTEGRACAO'];
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** 'AAAA-MM-DD' válida ou null; Date → 'AAAA-MM-DD'. */
function data(v) {
	if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	const t = String(v ?? '').trim().slice(0, 10);
	if (!DATA.test(t)) return null;
	const d = new Date(`${t}T00:00:00`);
	return Number.isNaN(d.getTime()) ? null : t;
}

/** Data e hora local "AAAA-MM-DD HH:MM:SS" (o Date do banco viraria UTC no JSON e a tela mostraria a hora errada). */
function dataHora(v) {
	if (!v) return null;
	const d = v instanceof Date ? v : new Date(String(v).replace(' ', 'T'));
	if (Number.isNaN(d.getTime())) return String(v);
	const z = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

const sn = (v) => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' || v === 'true' ? 'S' : 'N');
const ehS = (v) => sn(v) === 'S';
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => {
	const n = Number(v);
	return Number.isInteger(n) && n > 0 ? n : 0;
};
/**
 * Pedido da tela → { dados, problemas }. A senha só muda quando vem preenchida (ou com limpar_senha). O token não é
 * alterado por aqui (só por "Gerar novo token"); num parâmetro novo de aplicação pode vir digitado (ou é gerado).
 * O usuário e a senha (Basic Auth) e a empresa são o acesso da Demander: sem o campo no pedido, ficam como estão. O que
 * só a API do desktop usava (fila, situações, faturamento, liberações) não é lido nem gravado.
 */
function normalizar(pedido, { novo, tipoAtual = null }) {
	const p = pedido && typeof pedido === 'object' ? pedido : {};
	const problemas = [];
	const L = c.LIMITES;

	const descricao = texto(p.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > L.descricao) problemas.push(`A descrição tem no máximo ${L.descricao} caracteres.`);

	const tipo = novo ? (TIPOS.includes(p.tipo) ? p.tipo : 'APLICACAO') : tipoAtual;

	let token;
	if (novo && tipo === 'APLICACAO') {
		token = texto(p.token) || novoToken();
		if (!TOKEN_VALIDO.test(token)) problemas.push('O token deve ter 51 caracteres: 25 letras ou números, um ponto e mais 25 letras ou números. Use Gerar token.');
	}

	const usuario = p.usuario === undefined ? undefined : texto(p.usuario);
	if (usuario && usuario.length > L.usuario) problemas.push(`O usuário da Demander tem no máximo ${L.usuario} caracteres.`);
	let senha;
	if (ehS(p.limpar_senha)) senha = null;
	else if (texto(p.senha)) senha = texto(p.senha);
	if (senha && senha.length > L.senha) problemas.push(`A senha da Demander tem no máximo ${L.senha} caracteres.`);

	// Empresa dos pedidos da Demander: 0 = todas as empresas; ausente = como está
	let empresa;
	if (p.empresa_demander !== undefined && p.empresa_demander !== null) {
		empresa = inteiro(p.empresa_demander);
		if (!empresa && Number(p.empresa_demander) !== 0) problemas.push('Empresa dos pedidos da Demander: código inválido.');
	}

	// Segurança (vale para os tokens de integração)
	const colaborador = inteiro(p.colaborador_id);
	if (tipo === 'INTEGRACAO' && !colaborador) problemas.push('Escolha o usuário de integração do token (ou crie um).');
	const validade = texto(p.validade) ? data(p.validade) : null;
	if (texto(p.validade) && !validade) problemas.push('Validade: informe uma data válida.');
	const direto = texto(p.direto_ate) ? data(p.direto_ate) : null;
	if (texto(p.direto_ate) && !direto) problemas.push('Token direto aceito até: informe uma data válida.');
	let limite = null;
	if (texto(p.limite_minuto)) {
		limite = Number(p.limite_minuto);
		if (!Number.isInteger(limite) || limite < 1 || limite > L.limite_minuto) {
			problemas.push(`Limite por minuto: informe um número inteiro de 1 a ${L.limite_minuto} (vazio = padrão de ${L.limite_padrao}).`);
			limite = null;
		}
	}
	const ips = lerIps(p.ips_permitidos);
	if (ips.invalidos.length) problemas.push(`IPs permitidos: não reconhecido(s) ${ips.invalidos.join(', ')}. Use IPs (200.1.2.3) ou faixas (200.1.2.0/24), separados por vírgula.`);
	const ipsTexto = ips.itens.join(', ');
	if (ipsTexto.length > L.ips) problemas.push(`IPs permitidos: no máximo ${L.ips} caracteres.`);

	const dados = {
		descricao, tipo, token, senha,
		usuario: usuario === undefined ? undefined : usuario || null,
		empresa_demander: empresa,
		ativo: sn(p.ativo ?? 'S'),
		colaborador_id: tipo === 'INTEGRACAO' ? colaborador : null,
		validade, direto_ate: direto, limite_minuto: limite, ips_permitidos: ipsTexto || null,
	};
	return { dados, problemas };
}

/** Dados normalizados → colunas de parametro_api_sax (usuário e senha só entram quando vêm no pedido; o token, só na inclusão). */
function paraColunas(d) {
	const colunas = {
		DESCRICAO: d.descricao, ATIVO: d.ativo,
		COLABORADOR_ID: d.colaborador_id, VALIDADE: d.validade, ACEITA_TOKEN_DIRETO_ATE: d.direto_ate,
		LIMITE_MINUTO: d.limite_minuto, IPS_PERMITIDOS: d.ips_permitidos,
	};
	if (d.usuario !== undefined) colunas.USERNAME = d.usuario;
	if (d.senha !== undefined) colunas.PASSWORD = d.senha;
	return colunas;
}

/** Linha de parametro_api_sax → dados da tela (sem a senha e sem o token completo). */
function deColunas(r) {
	return {
		id: r.ID, descricao: r.DESCRICAO || '', tipo: r.TIPO || 'APLICACAO',
		mascarado: r.TOKEN ? mascararToken(r.TOKEN) : mascararPrefixo(r.TOKEN_PREFIXO), pode_mostrar: !!(r.TOKEN || r.TOKEN_CIFRADO),
		usuario: r.USERNAME || '', possui_senha: !!r.PASSWORD,
		ativo: sn(r.ATIVO ?? 'S'),
		colaborador_id: r.COLABORADOR_ID ? Number(r.COLABORADOR_ID) : null,
		validade: data(r.VALIDADE), direto_ate: data(r.ACEITA_TOKEN_DIRETO_ATE),
		limite_minuto: r.LIMITE_MINUTO ? Number(r.LIMITE_MINUTO) : null, ips_permitidos: r.IPS_PERMITIDOS || '',
		anterior_ate: dataHora(r.TOKEN_ANTERIOR_ATE),
		ultimo_uso: dataHora(r.ULTIMO_USO), ultimo_ip: r.ULTIMO_IP || '', ultima_forma: r.ULTIMA_FORMA || '',
	};
}

/** Texto do log do desktop (sem o token, que é a credencial). */
const textoLog = (id, descricao) => `PARAMETRO MaestriaTech API ${id}/${descricao || ''}`;

const ROTULO_TIPO = { APLICACAO: 'Aplicação', INTEGRACAO: 'Integração' };
const dataBr = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');

/** Empresas do acesso da Demander, para o log. */
const textoEmpresas = (empresas) => (empresas === undefined ? undefined : (empresas === null ? 'Todas' : empresas.join(', ') || 'Nenhuma'));

/** Resumo para a auditoria: o que mudou, sem token nem senha em claro. */
function resumo(d) {
	if (!d) return null;
	return {
		descricao: d.descricao, tipo: ROTULO_TIPO[d.tipo] || d.tipo, usuario: d.usuario || '', empresas: textoEmpresas(d.empresas), ativo: d.ativo,
		colaborador: d.colaborador_id || '', validade: dataBr(d.validade), direto_ate: dataBr(d.direto_ate),
		limite_minuto: d.limite_minuto || '', ips_permitidos: d.ips_permitidos || '',
	};
}

module.exports = {
	novoToken, TOKEN_VALIDO, TIPOS, ROTULO_TIPO, mascararToken, mascararPrefixo, normalizar, paraColunas, deColunas, textoLog, resumo, sn, data, dataHora,
};
