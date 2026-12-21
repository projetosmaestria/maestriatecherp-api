const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const transacao = require('../../services/financeiro/transacao_recebimento');
const baixa = require('../../services/financeiro/baixa');

/*
 * Financeiro > Pagamentos > Transação com recebimentos (SAX Web): o "Transação de pagamentos com recebimentos" do menu
 * Financeiro do desktop (TFRM_ConsultaTransacaoContaPagarComContaReceber + TFRM_CadastroTransacaoPagamentoComRecebimento).
 * A regra fica em services/financeiro/transacao_recebimento.js e a baixa no serviço único (baixa/transacao_titulos.js).
 *
 *   GET    /transacao_recebimento                      listagem (situação, período, cliente, fornecedor, texto)
 *   GET    /transacao_recebimento/opcoes               permissões, situações, tipos de data, caixa aberto e contas
 *   GET    /transacao_recebimento/titulos/:tipo        títulos em aberto do cliente (R) ou fornecedor (P)
 *   GET    /transacao_recebimento/:id                  transação com os títulos dos dois lados
 *   GET    /transacao_recebimento/:id/previa           plano da efetivação (o que cada título paga) e onde entra
 *   POST   /transacao_recebimento                      inclui
 *   PUT    /transacao_recebimento/:id                  altera (só pendente)
 *   DELETE /transacao_recebimento/:id                  exclui (só pendente)
 *   POST   /transacao_recebimento/:id/efetuar          efetua (baixa os títulos)
 *   POST   /transacao_recebimento/:id/estornar         estorna a efetivação
 *
 * Permissões: o desktop não conferia nenhuma. Como a transação baixa títulos a receber e a pagar, aqui a tela pede as
 * permissões de baixa dos dois lados (102.08 Baixar recebimentos e 115.07 Baixar pagamentos) e o estorno as de estorno
 * (102.09 e 115.08). Vale a liberação de empresas (títulos) e a lista de fornecedores do colaborador.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const PERMISSOES = {
	tela: [
		{ codigo: '102.08', rotulo: `Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Baixar (102.08)` },
		{ codigo: '115.07', rotulo: `Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Baixar (115.07)` },
	],
	estornar: [
		{ codigo: '102.09', rotulo: `Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Estornar (102.09)` },
		{ codigo: '115.08', rotulo: `Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Estornar (115.08)` },
	],
};
const ACOES = { tela: 'usar a transação de pagamentos com recebimentos (ela baixa títulos a receber e a pagar)', estornar: 'estornar transações de pagamentos com recebimentos' };

async function faltando(req, grupo) {
	const falta = [];
	for (const p of PERMISSOES[grupo]) if (!(await helper.verificarPermissao(p.codigo, req.userId))) falta.push(p);
	return falta;
}
function aviso(grupo, falta) {
	return `Você não tem permissão para ${ACOES[grupo]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br>`
		+ falta.map((p) => `<small>${CAMINHO} &gt; ${p.rotulo}</small>`).join('<br>');
}
async function exigir(req, res, grupo) {
	const falta = await faltando(req, grupo);
	if (!falta.length) return true;
	res.status(403).json({ message: aviso(grupo, falta), permissao: falta[0].codigo });
	return false;
}

const pk = (v) => helper.verificarCodificarPk(v);
const id = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Transação para a resposta: id codificado (numero = código para exibir). */
function saida(x) {
	if (!x) return x;
	const titulo = (t) => ({ ...t, numero: t.codigo, codigo: pk(t.codigo) });
	return {
		...x, numero: x.id, id: pk(x.id),
		receber_gerado: x.receber_gerado ? { numero: x.receber_gerado, codigo: pk(x.receber_gerado) } : null,
		pagar_gerado: x.pagar_gerado ? { numero: x.pagar_gerado, codigo: pk(x.pagar_gerado) } : null,
		...(x.receber ? { receber: x.receber.map(titulo) } : {}),
		...(x.pagar ? { pagar: x.pagar.map(titulo) } : {}),
	};
}

function erro(res, e, contexto) {
	if (e instanceof transacao.ErroTransacao || e instanceof transacao.ErroBaixa) {
		const lista = Array.isArray(e.detalhes) ? e.detalhes : e.detalhes && Array.isArray(e.detalhes.erros) ? e.detalhes.erros : undefined;
		return res.status(e.status).json({ message: e.message, erros: lista });
	}
	console.error(`Transação com recebimentos - ${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const ROTULOS = {
	descricao: 'Descrição', data_baixa: 'Data da baixa', cliente: 'Cliente', fornecedor: 'Fornecedor', situacao: 'Situação',
	total_receber: 'Total a receber', total_pagar: 'Total a pagar', cod_baixa: 'Código da baixa', receber_gerado: 'Título a receber gerado', pagar_gerado: 'Título a pagar gerado',
};
/** Campos do cabeçalho para o log de auditoria (antes/depois). */
const auditavel = (c) => (c ? {
	descricao: c.descricao, data_baixa: c.data_baixa, cliente: `${c.cliente.codigo} - ${c.cliente.nome}`, fornecedor: `${c.fornecedor.codigo} - ${c.fornecedor.nome}`,
	situacao: c.situacao, total_receber: c.total_receber, total_pagar: c.total_pagar, cod_baixa: c.cod_baixa || '', receber_gerado: c.receber_gerado || '', pagar_gerado: c.pagar_gerado || '',
} : null);
async function auditar(req, acao, antes, depois, descricao) {
	const registro = (depois || antes).id;
	await auditoria.registrar(req, { tabela: 'transacao_pgto', entidade: 'Transação de pagamentos com recebimentos', registroId: registro, acao, antes: auditavel(antes), depois: auditavel(depois), rotulos: ROTULOS, descricao });
}

const moeda = (v) => baixa.banco.moeda(v);

/** GET /opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const sessao = await baixa.caixa.abertaDoUsuario(null, req.userId);
		const contas = await transacao.contasDaBaixa(await contasAcesso.condicaoCompleta(req, 'C'));
		const faltaEstornar = await faltando(req, 'estornar');
		res.json({
			permissoes: { estornar: !faltaEstornar.length }, avisos: { estornar: faltaEstornar.length ? aviso('estornar', faltaEstornar) : '' },
			situacoes: transacao.SITUACOES, tipos_data: transacao.TIPOS_DATA, max_titulos: transacao.MAX_TITULOS,
			destino: sessao ? { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome } : { tipo: 'conta' },
			contas,
		});
	} catch (e) { erro(res, e, 'abrir a tela'); }
};

/** GET / */
module.exports.listar = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const q = { ...req.query, cliente: id(req.query.cliente) || '', fornecedor: id(req.query.fornecedor) || '' };
		const r = await transacao.listar(q, { filiais: await filiais.permitidas(req) });
		res.json({ data: r.data.map(saida), total: r.total });
	} catch (e) { erro(res, e, 'listar as transações'); }
};

/** GET /titulos/:tipo?pessoa=&transacao= */
module.exports.titulos = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const tipo = String(req.params.tipo || '').toUpperCase();
		const pessoa = id(req.query.pessoa);
		if (tipo === 'P' && pessoa && !(await fornecedorColaborador.liberado(req, pessoa))) return res.status(403).json({ message: fornecedorColaborador.MENSAGEM });
		const r = await transacao.titulosEmAberto(tipo, { pessoa, transacao: id(req.query.transacao), filiais: await filiais.permitidas(req) });
		res.json({ data: r.data.map((t) => ({ ...t, numero: t.codigo, codigo: pk(t.codigo) })), mais: r.mais });
	} catch (e) { erro(res, e, 'buscar os títulos em aberto'); }
};

/** GET /:id */
module.exports.detalhe = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const d = await transacao.detalhe(id(req.params.id), { filiais: await filiais.permitidas(req) });
		if (!d) return res.status(404).json({ message: 'Transação não encontrada.' });
		res.json(saida(d));
	} catch (e) { erro(res, e, 'abrir a transação'); }
};

/** GET /:id/previa */
module.exports.previa = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const p = await transacao.previa(id(req.params.id), { usuario: req.userId, filiais: await filiais.permitidas(req) });
		// Os títulos do plano vêm pelo código numérico (o mesmo `numero` dos títulos da transação)
		res.json({ transacao: saida(p.transacao), plano: p.plano, destino: p.destino });
	} catch (e) { erro(res, e, 'preparar a efetivação'); }
};

/** Corpo do cadastro com os códigos decodificados. */
const corpo = (d = {}) => ({
	...d, cliente: id(d.cliente), fornecedor: id(d.fornecedor),
	receber: (Array.isArray(d.receber) ? d.receber : []).map(id), pagar: (Array.isArray(d.pagar) ? d.pagar : []).map(id),
});

async function gravar(req, res, codigo) {
	if (!(await exigir(req, res, 'tela'))) return;
	const d = corpo(req.body);
	if (d.fornecedor && !(await fornecedorColaborador.liberado(req, d.fornecedor))) return res.status(403).json({ message: fornecedorColaborador.MENSAGEM });
	const r = await transacao.gravar(d, { id: codigo, filiais: await filiais.permitidas(req) });
	await auditar(req, codigo ? 'A' : 'I', r.antes, r.depois, `${d.receber.length} título(s) a receber e ${d.pagar.length} a pagar`);
	await auditoria.logDesktop(req, '5', `A transação ${r.id}/${r.depois.descricao} foi ${codigo ? 'alterada' : 'incluída'}.`);
	res.status(codigo ? 200 : 201).json({ message: codigo ? 'Transação alterada.' : 'Transação incluída.', transacao: saida(r.depois) });
}

/** POST / */
module.exports.incluir = async function (req, res) {
	try { await gravar(req, res, 0); } catch (e) { erro(res, e, 'gravar a transação'); }
};

/** PUT /:id */
module.exports.alterar = async function (req, res) {
	try {
		const codigo = id(req.params.id);
		if (!codigo) return res.status(404).json({ message: 'Transação não encontrada.' });
		await gravar(req, res, codigo);
	} catch (e) { erro(res, e, 'gravar a transação'); }
};

/** DELETE /:id */
module.exports.excluir = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const cab = await transacao.excluir(id(req.params.id), { filiais: await filiais.permitidas(req) });
		await auditar(req, 'E', cab, null, 'transação excluída');
		await auditoria.logDesktop(req, '5', `A transação ${cab.id}/${cab.descricao} foi excluída!`);
		res.json({ message: 'Transação excluída.' });
	} catch (e) { erro(res, e, 'excluir a transação'); }
};

/** POST /:id/efetuar { conta?, vencimento_restante? } */
module.exports.efetuar = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela'))) return;
		const d = req.body || {};
		const conta = id(d.conta);
		// Como a baixa comum (BAIXAR_RECEBER.pas): só as contas liberadas ao usuário em Contas do colaborador
		if (conta && !(await contasAcesso.liberada(req, conta))) return res.status(422).json({ message: 'A conta escolhida não está liberada para você (Cadastros > Colaboradores > Contas do colaborador).' });
		const r = await transacao.efetuar(id(req.params.id), { usuario: req.userId, conta, vencimentoRestante: d.vencimento_restante, filiais: await filiais.permitidas(req) });
		const cab = r.depois;
		await auditar(req, 'A', r.antes, cab, `transação efetuada (COD_BAIXA ${r.cod_baixa}, ${r.destino.tipo === 'caixa' ? `caixa ${r.destino.caixa_nome}` : `conta ${r.destino.conta_nome}`})`);
		for (const x of r.baixados) {
			const ident = `Cód.: ${x.codigo}; Documento: ${x.documento || x.codigo}; Valor: ${moeda(x.valor)}; Valor Pago: ${moeda(x.pago)}; Data do Pgto.: ${cab.data_baixa.split('-').reverse().join('/')}`;
			const pessoa = x.tipo === 'R' ? `Cliente: ${cab.cliente.codigo}/${cab.cliente.nome}` : `Fornecedor: ${cab.fornecedor.codigo}`;
			await auditoria.logDesktop(req, '5', `BAIXA DE ${x.tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - ${ident}; ${pessoa} - Código da transação de Contas a Pagar com Contas a Receber: ${cab.id}`);
			if (x.parcial) await auditoria.logDesktop(req, '1', `${x.tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Cód.: ${x.parcial.novo}; Documento: ${x.documento || x.codigo}; Valor: ${moeda(x.parcial.restante)} (restante da baixa parcial do Cód.: ${x.codigo} na transação ${cab.id})`);
		}
		for (const [tipo, lista] of Object.entries(r.fora)) {
			for (const c of lista) await auditoria.logDesktop(req, '5', `Removido ${tipo === 'R' ? 'recebimento' : 'pagamento'}: ${c} da transação ${cab.id}/${cab.descricao} pois o valor não foi utilizado na compensação.`);
		}
		await auditoria.logDesktop(req, '5', `A transação ${cab.id}/${cab.descricao} foi efetuada com sucesso! CODIGO_BAIXA_${r.destino.tipo === 'caixa' ? 'CAIXA' : 'CONTA'}=${r.cod_baixa}`
			+ `${r.gerado ? `; CONTA_${r.gerado.tipo === 'R' ? 'RECEBER' : 'PAGAR'}_GERADO_ID=${r.gerado.codigo}` : ''}`);
		res.json({
			message: `Transação efetuada: R$ ${moeda(r.plano.compensado)} compensados${r.gerado ? `; o restante de R$ ${moeda(r.gerado.valor)} ficou em aberto no título ${r.gerado.tipo === 'R' ? 'a receber' : 'a pagar'} ${r.gerado.codigo}` : ''}.`,
			transacao: saida(cab), cod_baixa: r.cod_baixa, destino: r.destino,
			gerado: r.gerado ? { ...r.gerado, numero: r.gerado.codigo, codigo: pk(r.gerado.codigo) } : null,
		});
	} catch (e) { erro(res, e, 'efetuar a transação'); }
};

/** POST /:id/estornar */
module.exports.estornar = async function (req, res) {
	try {
		if (!(await exigir(req, res, 'tela')) || !(await exigir(req, res, 'estornar'))) return;
		const r = await transacao.estornar(id(req.params.id), { filiais: await filiais.permitidas(req) });
		const cab = r.depois;
		await auditar(req, 'A', r.antes, cab, 'transação estornada');
		for (const x of r.estornos) await auditoria.logDesktop(req, '5', `ESTORNO DE BAIXA DE ${x.tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Cód.: ${x.codigo}; Documento: ${x.documento || x.codigo} - VIA ESTORNO DA TRANSAÇÃO ${cab.id}`);
		if (r.juntou) await auditoria.logDesktop(req, '5', `Título ${r.juntou.restante} (restante da baixa parcial) excluído e o valor de ${moeda(r.juntou.valor_restante)} devolvido ao título ${r.juntou.original} - VIA ESTORNO DA TRANSAÇÃO ${cab.id}`);
		await auditoria.logDesktop(req, '5', `A transação ${cab.id}/${cab.descricao} foi estornada com sucesso!`);
		res.json({ message: 'Transação estornada: os títulos voltaram a ficar em aberto.', transacao: saida(cab) });
	} catch (e) { erro(res, e, 'estornar a transação'); }
};
