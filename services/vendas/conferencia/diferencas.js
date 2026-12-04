const filiais = require('../../../utils/filiais_usuario');
const c = require('./comum');

/*
 * Auditoria da conferência às cegas (xlog.conferencia_diferenca): cada diferença entre o lido e o esperado (vendido
 * menos o já movimentado) que o conferente viu ao finalizar — FINALIZOU = S quando gravou assim mesmo, N quando voltou
 * a ler. Consultada no próprio SAX Separação, só das empresas liberadas para o usuário.
 *
 * GET /conferencia/diferencas?empresa=&data_inicial=&data_final=&pedido=&usuario=&finalizou=S|N&offset=&limit=
 */
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(c.texto(v)) ? c.texto(v) : null);

async function listar(req, q = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const r = {};
	let where = await filiais.condicao(req, 'd.EMPRESA_ID');
	const empresa = c.inteiro(q.empresa);
	if (empresa > 0) {
		if (!(await filiais.liberada(req, empresa))) throw new c.ErroConferencia(403, 'filial_nao_liberada', `A empresa ${empresa} não está liberada para você. Peça a liberação em Cadastros > Colaboradores > Liberação de filial.`);
		where += ' AND d.EMPRESA_ID = :empresa'; r.empresa = empresa;
	}
	const ini = dataValida(q.data_inicial);
	const fim = dataValida(q.data_final);
	if ((q.data_inicial && !ini) || (q.data_final && !fim)) throw new c.ErroConferencia(422, 'campos_invalidos', 'Datas no formato AAAA-MM-DD.');
	if (ini) { where += ' AND d.DATA_HORA >= :ini'; r.ini = `${ini} 00:00:00`; }
	if (fim) { where += ' AND d.DATA_HORA <= :fim'; r.fim = `${fim} 23:59:59`; }
	if (c.inteiro(q.pedido) > 0) { where += ' AND d.ORCAMENTO = :pedido'; r.pedido = c.inteiro(q.pedido); }
	if (c.inteiro(q.usuario) > 0) { where += ' AND d.USUARIO_ID = :usuario'; r.usuario = c.inteiro(q.usuario); }
	if (['S', 'N'].includes(c.texto(q.finalizou).toUpperCase())) { where += ' AND d.FINALIZOU = :fin'; r.fin = c.texto(q.finalizou).toUpperCase(); }
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 1000);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	try {
		const [tot] = await c.consultar(`SELECT COUNT(*) AS n FROM ${c.XLOG()}.conferencia_diferenca d WHERE 1 = 1${where}`, r);
		const l = await c.consultar(`SELECT d.ID, d.SESSAO_ID, d.DATA_HORA, d.ORCAMENTO, d.EMPRESA_ID, d.USUARIO_ID, d.APELIDO, d.ESTACAO, d.SEQUENCIA, d.PRODUTO,
				COALESCE(p.DESCRICAO, '') AS DESCRICAO, d.QTDE_ESPERADA, d.QTDE_LIDA, d.DIFERENCA, d.FINALIZOU
			FROM ${c.XLOG()}.conferencia_diferenca d LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = d.PRODUTO
			WHERE 1 = 1${where} ORDER BY d.DATA_HORA DESC, d.ID DESC LIMIT ${limit} OFFSET ${offset}`, r);
		return {
			total: Number(tot && tot.n) || 0,
			itens: l.map((x) => ({
				id: Number(x.ID), sessao_id: Number(x.SESSAO_ID), data_hora: c.dataSql(x.DATA_HORA), pedido: Number(x.ORCAMENTO), empresa: Number(x.EMPRESA_ID),
				usuario_id: Number(x.USUARIO_ID), apelido: c.texto(x.APELIDO), estacao: c.texto(x.ESTACAO), sequencia: Number(x.SEQUENCIA), produto: Number(x.PRODUTO),
				descricao: c.texto(x.DESCRICAO), esperado: c.arred(x.QTDE_ESPERADA), lido: c.arred(x.QTDE_LIDA), diferenca: c.arred(x.DIFERENCA), finalizou: c.texto(x.FINALIZOU) === 'S',
			})),
		};
	} catch (e) {
		if (c.tabelaNaoExiste(e)) return { total: 0, itens: [] };
		throw e;
	}
}

module.exports = { listar };
