const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const campoTipo = require('../../utils/xkey_pagamentos_campo');
const carta = require('../../services/financeiro/cobranca/carta');
const { gateway, ErroLink } = require('../../services/financeiro/link_pagamento');

/*
 * Parâmetros e Configurações > Integrações > XKEY Pagamentos (SAX desktop: menu "Recebimentos > XKEY Pagamentos" da tela
 * Empresas, uFrmParametroIntegracaoIncreazy.pas; tabela principal.integracao_increazy).
 *
 *   GET  /empresa/:id/integracao_xkey_pagamentos           configuração (token e hash nunca voltam)
 *   PUT  /empresa/:id/integracao_xkey_pagamentos           grava (token e hash vazios mantêm os atuais)
 *   POST /empresa/:id/integracao_xkey_pagamentos/testar    consulta a lista de links do serviço, sem criar nada
 *   GET  /xkey_pagamentos/ativa                            { ativa } — para o cartão do tipo de recebimento
 *
 * Os grupos Payment e Connect do desktop não são usados por nenhuma rotina e não aparecem aqui; o que estiver gravado fica
 * como está. O hash (WHITEHASH, no grupo Connect do desktop) é usado na consulta da situação do link.
 *
 * Permissões: 1014 (.01 consultar, .03 alterar, .06 testar) ou, na transição, 315 (.01 / .03), como as outras integrações.
 */

const PERMISSOES = { consultar: ['1014.01', '315.01'], alterar: ['1014.03', '315.03'], testar: ['1014.06', '315.03'] };
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const LOG = {
	tabela: 'integracao_increazy', entidade: 'Integração MaestriaTech Pagamentos',
	rotulos: {
		ativo: 'Integração ativa', url: 'URL', token: 'Token', hash: 'Hash de consulta', carta: 'Carta de cobrança do WhatsApp', tipo: 'Tipo de recebimento do crédito',
		plano: 'Plano financeiro do crédito', centro: 'Centro de custo do crédito', projeto: 'Projeto do crédito', atividade: 'Atividade do crédito',
	},
};

async function temPermissao(req, tipo) {
	for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
	return false;
}

const semPermissao = (res, acao, tipo) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
});

async function empresaExiste(id, req) {
	if (!/^\d+$/.test(String(id)) || !(await filiais.liberada(req, Number(id)))) return false;
	return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

// Vínculos do título gerado pelo pagamento do orçamento: { campo: [coluna, consulta do nome, rótulo] }
const VINCULOS = {
	tipo: ['TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID', () => `SELECT TRIM(NOME) AS nome FROM ${FIN()}.tip_rece WHERE CODIGO = :c`, 'Tipo de recebimento do crédito'],
	plano: ['PLANO_FINANCEIRO_CREDITO_ORCAMENTO_ID', () => `SELECT TRIM(NOME) AS nome FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c`, 'Plano financeiro do crédito'],
	centro: ['CENTRO_CUSTO_CREDITO_ORCAMENTO_ID', () => `SELECT TRIM(NOME) AS nome FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, 'Centro de custo do crédito'],
	projeto: ['PROJETO_CREDITO_ORCAMENTO_ID', () => `SELECT TRIM(DESCRICAO) AS nome FROM ${PUB()}.projeto WHERE ID_PROJETO = :c`, 'Projeto do crédito'],
	atividade: ['ATIVIDADE_CREDITO_ORCAMENTO_ID', () => `SELECT TRIM(DESCRICAO) AS nome FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :c`, 'Atividade do crédito'],
};

const linhaDaEmpresa = async (empresa) => (await consultar(`SELECT * FROM ${PRI()}.integracao_increazy WHERE EMPRESA_ID = :empresa ORDER BY (ATIVOECOMMERCE = 'S') DESC, ID DESC LIMIT 1`, { empresa: Number(empresa) }))[0] || null;

/** Dados da tela (sem o token e sem o hash). */
async function paraTela(empresa, linha) {
	const l = linha === undefined ? await linhaDaEmpresa(empresa) : linha;
	const saida = {
		empresa_id: Number(empresa), configurado: !!l, ativo: l && l.ATIVOECOMMERCE === 'S' ? 'S' : 'N', url: texto(l && l.URLECOMMERCE),
		acesso_configurado: !!texto(l && l.TOKENECOMMERCE), hash_configurado: !!texto(l && l.WHITEHASH), carta: null,
	};
	for (const [campo, [coluna, sql]] of Object.entries(VINCULOS)) {
		const codigo = Number(l && l[coluna]) || 0;
		if (!codigo) { saida[campo] = null; continue; }
		const [r] = await consultar(sql(), { c: codigo }).catch(() => []);
		saida[campo] = { codigo, nome: r ? r.nome : null };
	}
	const codigoCarta = Number(l && l.CARTA_COBRANCA_ID) || 0;
	if (codigoCarta) {
		const m = await carta.modelo(codigoCarta).catch(() => null);
		saida.carta = { codigo: codigoCarta, nome: m ? m.descricao : null };
	}
	return saida;
}

/** Cartas de WhatsApp ativas da empresa, dizendo se o texto traz o link (»G0). */
async function cartasDaEmpresa(empresa) {
	const lista = (await carta.modelos(Number(empresa))).filter((m) => m.whatsapp && !m.vazio);
	const saida = [];
	for (const m of lista) {
		const completo = await carta.modelo(m.id);
		const conteudo = completo.modelo_aprovado ? completo.variaveis.map((v) => v.valor).join(' ') : completo.texto;
		saida.push({ codigo: m.id, nome: m.descricao, formato: m.formato_nome, modelo_aprovado: m.modelo_aprovado, tem_link: /»G0/.test(String(conteudo)) });
	}
	return saida;
}

function paraLog(t, { token = '', hash = '' } = {}) {
	const nome = (x) => (x ? `${x.codigo}${x.nome ? ` - ${x.nome}` : ''}` : '');
	return {
		ativo: t.ativo, url: t.url, token: token || (t.acesso_configurado ? 'configurado' : ''), hash: hash || (t.hash_configurado ? 'configurado' : ''), carta: nome(t.carta),
		...Object.fromEntries(Object.keys(VINCULOS).map((k) => [k, nome(t[k])])),
	};
}

module.exports.obter = async function (req, res) {
	try {
		if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com o MaestriaTech Pagamentos', 'consultar');
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const [dados, cartas, tipos] = await Promise.all([
			paraTela(req.params.id), cartasDaEmpresa(req.params.id),
			consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${FIN()}.tip_rece WHERE INCREAZY = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND FILIAL = :f ORDER BY NOME`, { f: Number(req.params.id) }).catch(() => []),
		]);
		res.json({ ...dados, cartas, tipos_do_link: tipos });
	} catch (erro) {
		console.error('Erro em integracao_xkey_pagamentos.obter:', erro);
		res.status(500).json({ message: 'Erro ao consultar a integração com o MaestriaTech Pagamentos.' });
	}
};

/** Confere o corpo: { dados, token, hash, problemas }. Campo que não veio mantém o valor atual. */
async function montarDados(corpo, atual, empresa) {
	const c = corpo || {};
	const problemas = [];
	const codigo = (campo) => {
		if (c[campo] === undefined) return atual[campo] ? atual[campo].codigo : 0;
		const t = texto(c[campo]);
		return t === '' ? 0 : (/^\d+$/.test(t) ? Number(t) : NaN);
	};
	const dados = {
		ativo: (c.ativo === undefined ? atual.ativo : texto(c.ativo)) === 'S' ? 'S' : 'N', url: (c.url === undefined ? atual.url : texto(c.url)).replace(/\/+$/, ''), carta: codigo('carta'),
	};
	const token = texto(c.token);
	const hash = texto(c.hash);
	let url = null;
	try { url = dados.url ? new URL(dados.url) : null; } catch (e) { url = null; }
	if (dados.url && (!url || !/^https?:$/.test(url.protocol) || /\s/.test(dados.url))) problemas.push('URL inválida (use o endereço completo, começando com https://)');
	else if (url && url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|host\.docker\.internal)$/.test(url.hostname)) problemas.push('a URL precisa começar com https:// (o token e os dados do cliente passam por ela)');
	if (dados.url.length > 500) problemas.push('URL aceita no máximo 500 caracteres');
	if (token.length > 2000 || hash.length > 2000) problemas.push('Token e hash aceitam no máximo 2.000 caracteres');
	for (const [campo, [, sql, rotulo]] of Object.entries(VINCULOS)) {
		dados[campo] = codigo(campo);
		if (Number.isNaN(dados[campo])) problemas.push(`${rotulo}: código inválido`);
		else if (dados[campo] && !(await consultar(sql(), { c: dados[campo] })).length) problemas.push(`${rotulo}: código ${dados[campo]} não encontrado`);
	}
	if (dados.tipo > 0) {
		const [t] = await consultar(`SELECT IFNULL(USA_PAG_REC_ANTECIPADO, 'N') AS antecipado, IFNULL(ATIVO, 'S') AS ativo FROM ${FIN()}.tip_rece WHERE CODIGO = :c`, { c: dados.tipo });
		if (t && t.antecipado !== 'S') problemas.push('Tipo de recebimento do crédito: escolha um tipo com "Usa pagamento/recebimento antecipado" marcado');
		else if (t && t.ativo === 'N') problemas.push('Tipo de recebimento do crédito: o tipo está inativo');
	}
	if (dados.atividade > 0) {
		if (!(dados.projeto > 0)) problemas.push('Atividade do crédito: informe também o projeto');
		else if (!(await consultar(`SELECT 1 AS ok FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: dados.atividade, p: dados.projeto })).length) problemas.push('Atividade do crédito: a atividade não é do projeto escolhido');
	}
	if (Number.isNaN(dados.carta)) problemas.push('Carta de cobrança: código inválido');
	else if (dados.carta) {
		const m = await carta.modelo(dados.carta);
		if (!m || m.filial !== Number(empresa)) problemas.push(`Carta de cobrança: modelo ${dados.carta} não encontrado nesta empresa`);
		else if (!carta.FORMATOS_WHATSAPP.includes(m.formato)) problemas.push('Carta de cobrança: escolha um modelo de WhatsApp');
	}
	if (dados.ativo === 'S') {
		if (!dados.url) problemas.push('para ligar, informe a URL');
		if (!token && !atual.acesso_configurado) problemas.push('para ligar, informe o token');
		if (!hash && !atual.hash_configurado) problemas.push('para ligar, informe o hash (sem ele a situação dos links não é consultada)');
	}
	return { dados, token, hash, problemas };
}

module.exports.salvar = async function (req, res) {
	if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com o MaestriaTech Pagamentos', 'alterar');
	const empresa = Number(req.params.id);
	try {
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const linha = await linhaDaEmpresa(empresa);
		const antes = await paraTela(empresa, linha);
		const { dados, token, hash, problemas } = await montarDados(req.body, antes, empresa);
		if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
		const campos = {
			ATIVOECOMMERCE: dados.ativo, URLECOMMERCE: dados.url, CARTA_COBRANCA_ID: dados.carta || null, ...Object.fromEntries(Object.entries(VINCULOS).map(([k, [coluna]]) => [coluna, dados[k] || null])),
			...(token ? { TOKENECOMMERCE: token } : {}), ...(hash ? { WHITEHASH: hash } : {}),
		};
		const nomes = Object.keys(campos);
		if (linha) {
			await db_principal.query(`UPDATE ${PRI()}.integracao_increazy SET ${nomes.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...campos, id: linha.ID } });
		} else {
			await db_principal.query(`INSERT INTO ${PRI()}.integracao_increazy (EMPRESA_ID, ${nomes.join(', ')}) VALUES (:empresa, ${nomes.map((k) => `:${k}`).join(', ')})`, { type: QueryTypes.INSERT, replacements: { ...campos, empresa } });
		}
		const depois = await paraTela(empresa);
		const marca = (novo, tinha) => (novo ? (tinha ? 'alterado' : 'configurado') : '');
		await auditoria.registrar(req, {
			...LOG, registroId: empresa, acao: linha ? 'A' : 'I', descricao: `empresa ${empresa}`, antes: linha ? paraLog(antes) : null,
			depois: paraLog(depois, { token: marca(token, antes.acesso_configurado), hash: marca(hash, antes.hash_configurado) }),
		});
		if (dados.ativo === 'S') {
			await require('./integracoes').registrarAtivacao(req, empresa, 'increazy').catch((e) => console.error('MaestriaTech Pagamentos: falha ao registrar a ativação na loja:', e.message));
		}
		res.json({ message: 'Integração com o MaestriaTech Pagamentos salva.', data: depois });
	} catch (erro) {
		console.error('Erro em integracao_xkey_pagamentos.salvar:', erro);
		res.status(500).json({ message: 'Erro ao salvar a integração com o MaestriaTech Pagamentos.' });
	}
};

/** Consulta a lista de links do serviço com o hash (da tela ou o gravado). O token só é conferido ao gerar um link. */
module.exports.testar = async function (req, res) {
	if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com o MaestriaTech Pagamentos', 'testar');
	try {
		if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
		const l = await linhaDaEmpresa(req.params.id);
		const c = req.body || {};
		const gravada = texto(l && l.URLECOMMERCE).replace(/\/+$/, '');
		const url = texto(c.url).replace(/\/+$/, '') || gravada;
		// O hash gravado só vai para o endereço gravado: endereço novo exige o hash digitado
		const hash = texto(c.hash) || (url === gravada ? texto(l && l.WHITEHASH) : '');
		if (!/^https?:\/\/[^\s/]+/i.test(url)) return res.json({ ok: false, motivo: 'Informe a URL (endereço completo, começando com https://).' });
		if (!hash) return res.json({ ok: false, motivo: texto(l && l.WHITEHASH) ? 'A URL mudou: digite o hash de novo para testar o endereço novo.' : 'Informe o hash.' });
		const [ultimo] = await consultar(`SELECT TRIM(L.APP) AS app FROM ${FIN()}.ct_receb_linkpagamento L JOIN ${FIN()}.ct_receb R ON R.CODIGO = L.CT_RECEB_ID
			WHERE R.FILIAL = :f AND L.APP NOT IN ('', '0', 'SICREDI') ORDER BY L.ID DESC LIMIT 1`, { f: Number(req.params.id) }).catch(() => []);
		try {
			const r = await gateway.testar({ url, hash, app: ultimo ? ultimo.app : '' });
			res.json({ ok: true, links: r.links });
		} catch (e) {
			if (e instanceof ErroLink) return res.json({ ok: false, motivo: e.message.split(hash).join('***') });
			throw e;
		}
	} catch (erro) {
		console.error('Erro em integracao_xkey_pagamentos.testar:', erro);
		res.status(500).json({ message: 'Erro ao testar a integração com o MaestriaTech Pagamentos.' });
	}
};

module.exports.ativa = async function (req, res) {
	res.json({ ativa: await campoTipo.integracaoAtiva(req).catch(() => false) });
};
