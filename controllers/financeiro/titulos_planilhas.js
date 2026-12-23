const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const ContasReceber = require('../../models/financeiro/contas_receber');
const ContasPagar = require('../../models/financeiro/contas_pagar');
const receber = require('./contas_receber');
const pagar = require('./contas_pagar');
const pagarAcoes = require('./contas_pagar_acoes');
const planilhas = require('../../services/financeiro/titulo_planilhas');
const chequesCsv = require('../../services/financeiro/cheques_csv');
const rgbsys = require('../../services/financeiro/duplicatas_rgbsys');

/*
 * Planilhas e arquivos dos títulos (menus Exportação e Exportar das consultas RECEBER.pas e PAGAR.pas do SAX desktop):
 *
 *   GET  /contas_receber/planilha/rateios   102.05  uma linha por parte do rateio, com os filtros da listagem
 *   GET  /contas_pagar/planilha/rateios     115.05  idem
 *   GET  /contas_pagar/planilha/cheques     115.05  uma linha por cheque usado no pagamento (só títulos pagos)
 *   GET  /contas_pagar/:id/cheques_csv      115.20  cheques de terceiros do pagamento, no CSV do desktop
 *   POST /contas_receber/exportar_rgbsys    102.27  títulos marcados no layout RGBsys (até 500)
 *
 * Valem as regras da listagem: consulta (102.01 / 115.01), empresas liberadas, vendedor, fornecedores do colaborador,
 * origem e aprovação.
 */

const PERMISSOES = {
	receber: { codigo: '102.05', acao: 'exportar recebimentos', caminho: 'Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Relatórios (102.05)' },
	rgbsys: { codigo: '102.27', acao: 'exportar títulos no layout RGBsys', caminho: 'Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Exportar Layout RGBsys (102.27)' },
	pagar: { codigo: '115.05', acao: 'exportar pagamentos', caminho: 'Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Relatórios (115.05)' },
	consultarPagar: { codigo: '115.01', acao: 'consultar contas a pagar', caminho: 'Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' },
	cheques: { codigo: '115.20', acao: 'exportar os cheques do pagamento', caminho: 'Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Exportar Cheques (115.20)' },
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';

async function exigir(req, res, ...lista) {
	for (const p of lista) {
		if (req.supervisor !== 'S' && !(await helper.verificarPermissao(p.codigo, req.userId))) {
			res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.caminho}</small>`, permissao: p.codigo });
			return false;
		}
	}
	return true;
}

/** Ordem pedida pela tela: { campo, direcao } (JSON [{campo, ordem}] da listagem). */
function ordemDe(q, campo, direcao) {
	try {
		const o = JSON.parse(q.ordem || '');
		const item = Array.isArray(o) ? o[0] : o;
		return { campo: (item && String(item.campo || '')) || campo, direcao: item && item.ordem ? (String(item.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC') : direcao };
	} catch (e) {
		return { campo, direcao };
	}
}

/** Títulos dos filtros da tela → linhas da planilha. */
async function planilha(req, res, tipo, montar) {
	const R = tipo === 'R';
	const acesso = R ? await receber.acessoRecebimentos(req) : null;
	if (R && !acesso.permitido) return res.status(403).json({ message: receber.avisoPermissao('consultar o contas a receber', receber.PERMISSAO.consultar), permissao: '102.01' });
	if (!(await exigir(req, res, ...(R ? [PERMISSOES.receber] : [PERMISSOES.consultarPagar, PERMISSOES.pagar])))) return null;
	const filtros = R ? await receber.montarFiltros(req, req.query, acesso) : await pagar.montarFiltros(req, req.query);
	if (filtros.erro) return res.status(filtros.erro.status).json({ message: filtros.erro.message, erros: filtros.erro.erros });
	const Model = R ? ContasReceber : ContasPagar;
	const o = ordemDe(req.query, R ? 'vencimento' : 'codigo', R ? 'ASC' : 'DESC');
	const order = R ? receber.ordemFixa(o.campo, o.direcao) : [[Model.rawAttributes[o.campo] ? o.campo : 'codigo', o.direcao], ['codigo', o.direcao]];
	const titulos = await Model.findAll({ attributes: ['codigo'], where: filtros.where, order, raw: true, limit: planilhas.LIMITE + 1 });
	if (titulos.length > planilhas.LIMITE) return res.status(422).json({ message: `A planilha aceita até ${planilhas.LIMITE.toLocaleString('pt-BR')} títulos por vez. Reduza o período ou use mais filtros.` });
	const linhas = await montar(titulos.map((t) => Number(t.codigo)));
	return res.json({ total: linhas.length, titulos: titulos.length, aviso: filtros.aviso, data: linhas.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo) })) });
}

const rota = (acao, fn) => async function (req, res) {
	try {
		await fn(req, res);
	} catch (erro) {
		console.error(`Erro ao ${acao}:`, erro);
		if (!res.headersSent) res.status(500).json({ message: `Erro ao ${acao}.` });
	}
};

module.exports = {
	receberRateios: rota('montar a planilha com rateios', (req, res) => planilha(req, res, 'R', (c) => planilhas.porRateio('R', c))),
	pagarRateios: rota('montar a planilha com rateios', (req, res) => planilha(req, res, 'P', (c) => planilhas.porRateio('P', c))),
	pagarCheques: rota('montar a planilha de cheques', (req, res) => planilha(req, res, 'P', planilhas.porCheque)),

	chequesCsv: rota('exportar os cheques do pagamento', async (req, res) => {
		if (!(await exigir(req, res, PERMISSOES.consultarPagar, PERMISSOES.cheques))) return;
		const t = await pagarAcoes.tituloDaRota(req, res);
		if (!t) return;
		const r = await chequesCsv.doTitulo(Number(t.CODIGO));
		if (!r.quantidade) { res.status(409).json({ message: 'Este pagamento não tem cheques de terceiros para exportar.' }); return; }
		res.set({ 'Content-Type': 'text/csv; charset=windows-1252', 'Content-Disposition': `attachment; filename="${r.nome}"`, 'X-Quantidade-Cheques': String(r.quantidade) });
		res.send(r.conteudo);
	}),

	exportarRgbsys: rota('exportar os títulos para o RGBsys', async (req, res) => {
		const acesso = await receber.acessoRecebimentos(req);
		if (!acesso.permitido) { res.status(403).json({ message: receber.avisoPermissao('consultar o contas a receber', receber.PERMISSAO.consultar), permissao: '102.01' }); return; }
		if (!(await exigir(req, res, PERMISSOES.rgbsys))) return;
		const corpo = req.body || {};
		const recusar = (message) => { res.status(422).json({ message, erros: [message] }); };
		const lista = Array.isArray(corpo.codigos) ? corpo.codigos : String(corpo.codigos ?? '').split(',');
		const codigos = [...new Set(lista.map((c) => Number(helper.verificarDecodificarPk(String(c ?? '').trim()))).filter((c) => Number.isInteger(c) && c > 0))];
		if (!codigos.length) { recusar('Selecione os títulos que vão no arquivo.'); return; }
		if (codigos.length > rgbsys.LIMITE) { recusar(`O arquivo aceita até ${rgbsys.LIMITE} títulos por vez.`); return; }
		const filtros = await receber.montarFiltros(req, { situacao: 'todos', codigos: codigos.join(',') }, acesso);
		if (filtros.erro) { res.status(filtros.erro.status).json({ message: filtros.erro.message, erros: filtros.erro.erros }); return; }
		const vistos = new Set((await ContasReceber.findAll({ attributes: ['codigo'], where: filtros.where, raw: true })).map((t) => Number(t.codigo)));
		const fora = codigos.filter((c) => !vistos.has(c));
		if (fora.length) { res.status(404).json({ message: `Título não encontrado: ${fora.slice(0, 20).map((c) => helper.verificarCodificarPk(c)).join(', ')}.` }); return; }

		const conferir = corpo.conferir === true || String(corpo.conferir) === '1';
		const r = await rgbsys.preparar(codigos, { gerar: !conferir });
		if (conferir) {
			res.json({ nome: r.nome, quantidade: r.quantidade, valor: r.valor, ja_exportados: r.ja_exportados.map((x) => ({ ...x, codigo: helper.verificarCodificarPk(x.codigo) })) });
			return;
		}
		await auditoria.registrarLote(req, r.titulos.map((t) => ({
			tabela: receber.LOG.tabela, entidade: receber.LOG.entidade, registroId: Number(t.codigo), acao: 'A',
			antes: { [rgbsys.CAMPO_LOG]: '' }, depois: { [rgbsys.CAMPO_LOG]: r.nome }, rotulos: { [rgbsys.CAMPO_LOG]: rgbsys.ROTULO_LOG }, descricao: String(t.documento || '').trim() || String(t.codigo),
		})));
		res.set({ 'Content-Type': 'text/plain; charset=windows-1252', 'Content-Disposition': `attachment; filename="${r.nome}"`, 'X-Quantidade-Titulos': String(r.quantidade) });
		res.send(r.conteudo);
	}),
};
