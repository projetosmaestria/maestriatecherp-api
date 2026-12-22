const c = require('../comum');

/*
 * Peças comuns dos relatórios de contrato da Editora: o que é contrato da Editora, as situações, o filtro e os recursos
 * que dependem do banco (nem todo cliente tem as colunas da Editora nem o banco pedagógico).
 */

const SITUACOES = [
	{ valor: 'EA', texto: 'Em aberto' }, { valor: 'AI', texto: 'Aprovado integral' }, { valor: 'AP', texto: 'Aprovado parcial' }, { valor: 'FI', texto: 'Faturado integral' },
	{ valor: 'FP', texto: 'Faturado parcial' }, { valor: 'BM', texto: 'Baixa manual' }, { valor: 'RE', texto: 'Reprovado' }, { valor: 'CA', texto: 'Cancelado' },
];
const nomeSituacao = (v) => (SITUACOES.find((s) => s.valor === v) || { texto: v || '' }).texto;
const NOME_VENDEDOR = (alias) => `COALESCE(NULLIF(TRIM(${alias}.NOME), ''), TRIM(${alias}.APELIDO))`;

/** Vínculo com o periódico: item de produto ou de serviço com PERIODICO_ID. */
const comPeriodico = (filtro = '> 0') => `(EXISTS (SELECT 1 FROM ${c.PRI()}.pro_orca pe WHERE pe.ORCAMENTO = a.CODIGO AND pe.PERIODICO_ID ${filtro})
	OR EXISTS (SELECT 1 FROM ${c.PRI()}.ser_orca se WHERE se.ORCAMENTO = a.CODIGO AND se.PERIODICO_ID ${filtro}))`;
const CURSO = 'IFNULL(a.LIG_ID_CURSO, 0)';

/** Falta estrutura da Editora no banco do cliente: responde claro, em vez de erro de SQL. */
async function exigirEstrutura() {
	if (await c.temColuna('principal', 'pro_orca', 'PERIODICO_ID') && await c.temColuna('principal', 'ser_orca', 'PERIODICO_ID') && await c.temColuna('principal', 'cad_orca', 'LIG_ID_CURSO')) return;
	throw c.erro(409, 'Este banco ainda não tem os campos de contrato da Editora: atualize o banco pelo MaestriaTech desktop ou peça ao suporte.');
}
const temPedagogico = () => c.temColuna('pedagogico', 'curso', 'ID_CURSO');

/** Lista "1,2,3" ou [1,2,3] só com códigos válidos. */
const lista = (v) => c.codigos([].concat(v ?? []).flatMap((x) => String(x).split(',')));
const textos = (v, validos) => [].concat(v ?? []).flatMap((x) => String(x).split(',')).filter((x) => validos.includes(x));

/** Data final maior que a inicial em cada período: 422 com a mensagem do período. */
function conferirPeriodos(q, periodos) {
	const erros = periodos.filter(([chave]) => c.data(q[`${chave}_inicio`]) && c.data(q[`${chave}_fim`]) && c.data(q[`${chave}_inicio`]) > c.data(q[`${chave}_fim`]))
		.map(([, rotulo]) => `${rotulo}: a data inicial é maior que a final.`);
	if (erros.length) throw c.erro(422, erros.join(' '), erros);
}

/** Linhas filhas por contrato: Map(contrato → linhas). */
async function porContrato(sql, contratos) {
	const mapa = new Map();
	if (!contratos.length) return mapa;
	for (const l of await c.b.consultar(sql, { contratos })) {
		const { contrato, ...resto } = l;
		if (!mapa.has(Number(contrato))) mapa.set(Number(contrato), []);
		mapa.get(Number(contrato)).push(resto);
	}
	return mapa;
}

module.exports = { SITUACOES, nomeSituacao, NOME_VENDEDOR, comPeriodico, CURSO, exigirEstrutura, temPedagogico, lista, textos, conferirPeriodos, porContrato };
