const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const emailServico = require('../../services/vendas/orcamento_email');
const { PERMISSAO, CAMINHO_003 } = require('./colaborador');

/*
 * Cadastros > Colaboradores: conta de e-mail do colaborador, usada para enviar orçamentos e pedidos (as colunas que o
 * desktop já tem em cad_vend, CadVendedores.pas aba E-mail) e a regra de qual conta usar (ENVIO_EMAIL_ORCAMENTO, só do
 * SAX Web; ver services/vendas/orcamento_email.js).
 *
 *   GET  /colaborador/:id/conta_email          campos da conta (a senha só como acesso_configurado)
 *   PUT  /colaborador/:id/conta_email          grava (senha em branco mantém a atual; senha_limpar apaga)
 *   POST /colaborador/:id/conta_email/testar   { para, campos da tela } e-mail de teste sem gravar
 *
 * Quem pode: 003.03 Alterar (Colaboradores) ou o próprio colaborador (para trocar a senha do e-mail dele). A senha
 * nunca sai nas respostas nem no log (o histórico registra só que foi alterada).
 */

const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const LOG = {
	tabela: 'cad_vend', entidade: 'Colaborador',
	rotulos: {
		envio_email_orcamento: 'Conta do e-mail dos orçamentos', nome_email: 'Nome do remetente', host_email: 'Servidor de e-mail (SMTP)',
		porta_email: 'Porta do e-mail', usuario_email: 'Usuário do e-mail', senha_email: 'Senha do e-mail', autenticacao_email: 'Servidor exige autenticação',
		autenticacao_email_tls: 'Conexão segura (TLS)', autenticacao_email_tls_tipo: 'Tipo de conexão segura', assinatura_email: 'Assinatura do e-mail',
		tipo_config_email: 'Formato do e-mail',
	},
};
// campo da tela → coluna, tamanho e tipo
const CAMPOS = {
	nome_email: { col: 'NOME_EMAIL', max: 100 }, host_email: { col: 'HOST_EMAIL', max: 100 }, porta_email: { col: 'PORTA_EMAIL', numero: true },
	usuario_email: { col: 'USUARIO_EMAIL', max: 50 }, autenticacao_email: { col: 'AUTENTICACAO_EMAIL', sn: true },
	autenticacao_email_tls: { col: 'AUTENTICACAO_EMAIL_TLS', sn: true }, autenticacao_email_tls_tipo: { col: 'AUTENTICACAO_EMAIL_TLS_TIPO', lista: emailServico.TLS_TIPOS },
	assinatura_email: { col: 'ASSINATURA_EMAIL', max: 2000 }, tipo_config_email: { col: 'TIPO_CONFIG_EMAIL', lista: ['HTML', 'MATRICIAL'] },
	envio_email_orcamento: { col: 'ENVIO_EMAIL_ORCAMENTO', lista: Object.keys(emailServico.REGRAS), opcional: true },
};

const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const aviso = (acao) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_003} &gt; Marcar Alterar (003.03)</small>`;

async function podeAlterar(req, codigo) {
	if (Number(req.userId) === codigo) return true;
	return helper.verificarPermissao(PERMISSAO.alterar, req.userId);
}

let temRegra = null;
async function colunaRegra() {
	if (temRegra !== null) return temRegra;
	const [c] = await consultar(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :b AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'ENVIO_EMAIL_ORCAMENTO'`, { b: PUB() });
	temRegra = Number(c && c.n) > 0;
	return temRegra;
}

async function ler(codigo) {
	const regra = await colunaRegra();
	const cols = Object.entries(CAMPOS).filter(([, c]) => regra || !c.opcional).map(([k, c]) => `${c.col} \`${k}\``).join(', ');
	const [v] = await consultar(`SELECT CODIGO codigo, TRIM(EMAIL) email, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, ${cols},
		(TRIM(COALESCE(SENHA_EMAIL, '')) <> '') acesso_configurado FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo });
	if (!v) return null;
	for (const k of Object.keys(CAMPOS)) if (typeof v[k] === 'string') v[k] = v[k].trim();
	v.porta_email = Number(v.porta_email) || 0;
	v.envio_email_orcamento = regra ? (emailServico.REGRAS[t(v.envio_email_orcamento).toUpperCase()] ? t(v.envio_email_orcamento).toUpperCase() : 'P') : 'P';
	v.tipo_config_email = t(v.tipo_config_email).toUpperCase() === 'MATRICIAL' ? 'MATRICIAL' : 'HTML';
	v.acesso_configurado = Number(v.acesso_configurado) === 1;
	v.regra_disponivel = regra;
	return v;
}

/** Situação da conta para a tela: completa ou o que falta (regra do desktop). */
async function situacaoConta(codigo) {
	const c = await emailServico.contaColaborador(codigo);
	return c ? { completa: !!c.conta, faltando: c.faltando } : { completa: false, faltando: [] };
}

/** GET /colaborador/:id/conta_email */
module.exports.ler = async function (req, res) {
	try {
		const codigo = codigoDe(req);
		if (!codigo) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const v = await ler(codigo);
		if (!v) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		res.json({ ...v, codigo: helper.verificarCodificarPk(v.codigo), ...(await situacaoConta(codigo)), regras: emailServico.REGRAS, pode_alterar: await podeAlterar(req, codigo) });
	} catch (erro) {
		console.error('Conta de e-mail do colaborador:', erro);
		res.status(500).json({ message: 'Erro ao carregar a conta de e-mail.' });
	}
};

/** PUT /colaborador/:id/conta_email */
module.exports.gravar = async function (req, res) {
	try {
		const codigo = codigoDe(req);
		if (!codigo) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		if (!(await podeAlterar(req, codigo))) return res.status(403).json({ message: aviso('alterar a conta de e-mail de outro colaborador') });
		const antes = await ler(codigo);
		if (!antes) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const b = req.body || {};
		const sets = {};
		const problemas = [];
		for (const [k, c] of Object.entries(CAMPOS)) {
			if (b[k] === undefined || (c.opcional && !antes.regra_disponivel)) continue;
			let valor = b[k] === null ? '' : b[k];
			if (typeof valor === 'boolean') valor = valor ? 'S' : 'N';
			valor = String(valor).trim();
			if (c.sn) valor = valor.toUpperCase() === 'S' ? 'S' : 'N';
			else if (c.numero) {
				const n = valor === '' ? 0 : Number(valor);
				if (!Number.isInteger(n) || n < 0 || n > 65535) { problemas.push(`${LOG.rotulos[k]}: informe um número de 0 a 65535`); continue; }
				valor = n;
			} else if (c.lista) {
				if (k !== 'autenticacao_email_tls_tipo') valor = valor.toUpperCase();
				if (!(valor === '' && k === 'autenticacao_email_tls_tipo') && !c.lista.includes(valor)) { problemas.push(`${LOG.rotulos[k]}: valor inválido`); continue; }
			} else if (c.max && valor.length > c.max) { problemas.push(`${LOG.rotulos[k]}: use até ${c.max} caracteres`); continue; }
			sets[c.col] = valor;
		}
		const novaSenha = b.senha_email === undefined || b.senha_email === null ? '' : String(b.senha_email);
		const limpar = b.senha_email_limpar === true || b.senha_email_limpar === 'S';
		if (novaSenha.length > 50) problemas.push('Senha do e-mail: use até 50 caracteres');
		if (limpar) sets.SENHA_EMAIL = '';
		else if (novaSenha) sets.SENHA_EMAIL = novaSenha;
		// Servidor preenchido pede porta e o e-mail do colaborador (remetente)
		const host = sets.HOST_EMAIL !== undefined ? sets.HOST_EMAIL : antes.host_email;
		const porta = sets.PORTA_EMAIL !== undefined ? sets.PORTA_EMAIL : antes.porta_email;
		if (t(host) && !(Number(porta) > 0)) problemas.push('Informe a porta do servidor de e-mail');
		if (t(host) && !emailServico.EMAIL_VALIDO.test(t(antes.email))) problemas.push('Preencha o E-mail do colaborador (no card Principal): ele é o remetente dos orçamentos');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		if (Object.keys(sets).length) {
			const lista = Object.keys(sets);
			await publico.query(`UPDATE ${PUB()}.cad_vend SET ${lista.map((c, i) => `${c} = :v${i}`).join(', ')} WHERE CODIGO = :codigo`,
				{ replacements: { ...Object.fromEntries(lista.map((c, i) => [`v${i}`, sets[c]])), codigo } });
		}
		const depois = await ler(codigo);
		const log = (v, senhaMudou) => ({ ...Object.fromEntries(Object.keys(CAMPOS).map((k) => [k, v[k]])), senha_email: senhaMudou });
		const senhaMudou = sets.SENHA_EMAIL !== undefined;
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', descricao: `${depois.nome} - conta de e-mail`,
			antes: log(antes, senhaMudou ? (antes.acesso_configurado ? 'anterior' : '') : ''), depois: log(depois, senhaMudou ? (limpar ? 'apagada' : 'alterada') : ''),
		});
		res.json({ ...depois, codigo: helper.verificarCodificarPk(depois.codigo), ...(await situacaoConta(codigo)), message: 'Conta de e-mail gravada.' });
	} catch (erro) {
		console.error('Gravar a conta de e-mail do colaborador:', erro);
		res.status(500).json({ message: 'Erro ao gravar a conta de e-mail.' });
	}
};

/** POST /colaborador/:id/conta_email/testar { para, campos da tela } */
module.exports.testar = async function (req, res) {
	try {
		const codigo = codigoDe(req);
		if (!codigo) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		if (!(await podeAlterar(req, codigo))) return res.status(403).json({ message: aviso('testar a conta de e-mail de outro colaborador') });
		const g = await ler(codigo);
		if (!g) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const b = req.body || {};
		const para = t(b.para);
		if (!emailServico.EMAIL_VALIDO.test(para)) return res.status(422).json({ message: 'Informe um e-mail válido para receber o teste.', erros: ['E-mail do teste inválido.'] });
		const v = (k) => (b[k] !== undefined && b[k] !== null && String(b[k]) !== '' ? b[k] : g[k]);
		let senha = b.senha_email ? String(b.senha_email) : '';
		if (!senha) {
			const [s] = await consultar(`SELECT SENHA_EMAIL s FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo });
			senha = (s && s.s) || '';
		}
		const { conta, faltando } = emailServico.montarConta({
			origem: 'colaborador', rotulo: `conta de e-mail de ${g.nome}`, email: g.email, nome: v('nome_email') || g.nome, host: v('host_email'), porta: v('porta_email'),
			usuario: v('usuario_email'), senha, autenticar: v('autenticacao_email'), tls: v('autenticacao_email_tls'), tlsTipo: v('autenticacao_email_tls_tipo'),
			assinatura: v('assinatura_email'), formato: v('tipo_config_email'), exigirSenha: true,
		});
		if (!conta) return res.status(422).json({ message: `Falta preencher: ${faltando.join(', ')}.`, erros: faltando });
		const r = await emailServico.testar(conta, para, { quem: g.nome });
		res.json({ message: `E-mail de teste enviado para ${r.para} (remetente ${r.remetente}). Confira a caixa de entrada e o spam.` });
	} catch (erro) {
		if (erro instanceof emailServico.ErroEmail) return res.status(erro.status).json({ message: erro.message });
		console.error('Teste da conta de e-mail do colaborador:', erro);
		res.status(500).json({ message: 'Erro ao testar o e-mail.' });
	}
};
