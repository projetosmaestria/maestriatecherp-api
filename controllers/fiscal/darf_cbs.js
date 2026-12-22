const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const darf = require('../../services/fiscal/darf_cbs');

/*
 * DARF da CBS: só a parte HTTP (permissão, leitura da requisição, auditoria e resposta). Regras em
 * services/fiscal/darf_cbs. Rotas /darf_cbs.
 *   - saldo do período (CONTRIBUINTE): tela Débitos de CBS, gerar com 1060.05, ver com 1060.01;
 *   - notas do fornecedor (ADQUIRENTE): tela Créditos de CBS/IBS, gerar com 1052.07, ver com 1052.01.
 */

const CAMINHOS = {
	1060: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1060 - Débitos de CBS',
	1052: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1052 - Créditos de CBS/IBS',
};
const FUNCOES = {
	'1060.01': ['Consultar', 'ver os DARFs do saldo do período'],
	'1060.05': ['Gerar DARF do período', 'gerar o DARF do saldo do período'],
	'1052.01': ['Consultar', 'ver os DARFs das notas do fornecedor'],
	'1052.07': ['Gerar DARF das notas do fornecedor', 'gerar o DARF das notas do fornecedor'],
};
const VER = { CONTRIBUINTE: '1060.01', ADQUIRENTE: '1052.01' };
const GERAR = { CONTRIBUINTE: '1060.05', ADQUIRENTE: '1052.07' };
const LOG = {
	tabela: 'cbs_darf', entidade: 'DARF da CBS',
	rotulos: { tipo: 'Tipo', base: 'Raiz do CNPJ', periodo: 'Período', opcao: 'Pagamento', valor: 'Valor parcial', notas: 'Notas', abater: 'Abater do fornecedor', criar_titulo: 'Criar título', filial: 'Empresa do título', conferido: 'Conferi com o contador', substitui: 'Substitui o DARF', motivo: 'Motivo' },
};

function negar(res, codigo) {
	const [funcao, acao] = FUNCOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHOS[codigo.slice(0, 4)]} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
}

async function permitido(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	negar(res, codigo);
	return false;
}

/** Tipos de DARF que o usuário pode ver. */
async function tiposVisiveis(req) {
	const tipos = [];
	for (const [tipo, codigo] of Object.entries(VER)) if (await helper.verificarPermissao(codigo, req.userId)) tipos.push(tipo);
	return tipos;
}

function responderErro(res, erro, contexto) {
	if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], abertos: erro.abertos, ...(erro.licenca !== undefined ? { licenca: erro.licenca } : {}), ...(erro.licenca_indisponivel ? { licenca_indisponivel: true } : {}) });
	console.error(`DARF da CBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const tipoDe = (v) => (v === 'ADQUIRENTE' ? 'ADQUIRENTE' : 'CONTRIBUINTE');

/** GET /darf_cbs/previa?base&periodo&filial — DARF do saldo do período (1060.05). */
module.exports.previaPeriodo = async function (req, res) {
	if (!await permitido(req, res, GERAR.CONTRIBUINTE)) return;
	try { res.json(await darf.consulta.previaContribuinte(req, req.query)); } catch (erro) { responderErro(res, erro, 'carregar o saldo do período'); }
};

/** POST /darf_cbs/previa_notas { ids, filial } — DARF das notas do fornecedor (1052.07). */
module.exports.previaNotas = async function (req, res) {
	if (!await permitido(req, res, GERAR.ADQUIRENTE)) return;
	try { res.json(await darf.consulta.previaAdquirente(req, req.body || {})); } catch (erro) { responderErro(res, erro, 'carregar as notas'); }
};

/** POST /darf_cbs — pede o DARF à Receita. */
module.exports.create = async function (req, res) {
	const corpo = req.body || {};
	const tipo = tipoDe(corpo.tipo);
	if (!await permitido(req, res, GERAR[tipo])) return;
	try {
		const r = await darf.receita.pedir(req, { ...corpo, tipo });
		await auditoria.registrar(req, {
			...LOG, registroId: r.id, acao: 'I', descricao: `DARF ${r.id} pedido à Receita`,
			depois: {
				tipo: darf.regras.TIPOS[tipo], base: corpo.base || '', periodo: corpo.periodo || '', opcao: corpo.opcao === 'PAGAMENTO_PARCIAL' ? 'Parcial' : 'Total',
				valor: corpo.opcao === 'PAGAMENTO_PARCIAL' ? corpo.valor || '' : '', notas: Array.isArray(corpo.ids) ? corpo.ids.length : '', abater: tipo === 'ADQUIRENTE' ? (corpo.abater === false ? 'Não' : 'Sim') : '',
				criar_titulo: corpo.criar_titulo === false ? 'Não' : 'Sim', filial: corpo.filial || '', conferido: corpo.conferido ? 'Sim' : 'Não', substitui: corpo.substituir_id || '', motivo: corpo.motivo || '',
			},
		});
		res.status(201).json({ id: r.id, segundos: r.segundos, message: 'Pedido enviado à Receita. O DARF fica pronto em instantes.' });
	} catch (erro) { responderErro(res, erro, 'pedir o DARF'); }
};

/** GET /darf_cbs?tipo&periodo&chave&situacao&limit&offset */
module.exports.index = async function (req, res) {
	try {
		const tipos = await tiposVisiveis(req);
		if (!tipos.length) return negar(res, req.query.tipo === 'ADQUIRENTE' ? VER.ADQUIRENTE : VER.CONTRIBUINTE);
		if (req.query.tipo && !tipos.includes(req.query.tipo)) return negar(res, VER[tipoDe(req.query.tipo)]);
		res.json(await darf.consulta.listar(req, req.query, tipos));
	} catch (erro) { responderErro(res, erro, 'carregar os DARFs'); }
};

module.exports.read = async function (req, res) {
	try {
		const tipos = await tiposVisiveis(req);
		if (!tipos.length) return negar(res, VER.CONTRIBUINTE);
		res.json(await darf.consulta.detalhe(req, req.params.id, tipos));
	} catch (erro) { responderErro(res, erro, 'carregar o DARF'); }
};

module.exports.pdf = async function (req, res) {
	try {
		const tipos = await tiposVisiveis(req);
		if (!tipos.length) return negar(res, VER.CONTRIBUINTE);
		const r = await darf.consulta.pdf(req, req.params.id, tipos);
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', `attachment; filename="${r.nome}"`);
		res.send(r.pdf);
	} catch (erro) { responderErro(res, erro, 'baixar o PDF do DARF'); }
};

/** POST /darf_cbs/:id/verificar — confere o pedido na Receita (a tela chama enquanto espera). */
module.exports.verificar = async function (req, res) {
	try {
		const tipos = await tiposVisiveis(req);
		if (!tipos.length) return negar(res, VER.CONTRIBUINTE);
		await darf.consulta.linha(req, req.params.id, tipos);
		const r = await darf.receita.verificar(Number(req.params.id));
		res.json({ ...r, darf: await darf.consulta.detalhe(req, req.params.id, tipos) });
	} catch (erro) { responderErro(res, erro, 'conferir o DARF na Receita'); }
};
