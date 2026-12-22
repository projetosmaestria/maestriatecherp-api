const c = require('../comum');
const base = require('./base_contrato');

/*
 * Editora > Relatórios gerenciais > Exportar contratos (SAX desktop: uFrmExportarContratosAssinaturas.pas): os contratos
 * do período com os contatos do cliente e a edição inicial, para trabalhar na planilha. Sem periódico, status, curso e
 * produto no filtro entram também as notas de serviço sem pedido, como no desktop.
 *
 * Diferenças de propósito: só contratos (o desktop trazia também orçamentos e pedidos), só as empresas liberadas ao
 * usuário e sem notas canceladas.
 */

const PRI = c.PRI;
const PUB = c.PUB;
const LIMITE_TELA = 100;
const LIMITE = 20000;

const coluna = (rotulo, tipo = 'texto') => ({ rotulo, tipo });
const COLUNAS = {
	codigo: coluna('Contrato', 'numero'), origem: coluna('Origem'), data_cadastro: coluna('Cadastro', 'data'), cliente: coluna('Cliente'), email_fiscal: coluna('E-mail fiscal'), email: coluna('E-mail'),
	telefone_comercial: coluna('Telefone comercial'), telefone_residencial: coluna('Telefone residencial'), edicao_inicial: coluna('Edição inicial', 'numero'), curso_codigo: coluna('Cód. curso', 'numero'), curso: coluna('Curso'),
	descricao: coluna('Descrição'), vendedor_contrato: coluna('Vendedor do contrato'), vendedor_cliente: coluna('Vendedor do cliente'), status: coluna('Status'), produto: coluna('Produto'), servico: coluna('Serviço', 'numero'),
};

const codigoNome = (codigo, nome) => `IF(${codigo} > 0, CONCAT(${codigo}, ' - ', IFNULL(TRIM(${nome}), '')), '')`;

function montar(q, { condicaoContrato = '', condicaoNota = '', proprio = 0, pedagogico = false }) {
	base.conferirPeriodos(q, [['cadastro', 'Período de cadastro']]);
	const contrato = [`a.TIPO = '4'${condicaoContrato}`];
	const nota = [`nf.PEDIDO = 0 AND nf.CANCELADA <> 'S'${condicaoNota}`];
	const repl = {};
	const nos = (textos, chave, valor) => { textos.forEach(([alvo, sql]) => alvo.push(sql)); repl[chave] = valor; };
	const de = c.data(q.cadastro_inicio);
	const ate = c.data(q.cadastro_fim);
	if (de) nos([[contrato, 'a.DATA_CADASTRO >= :de'], [nota, 'nf.DATA_CADASTRO >= :de']], 'de', de);
	// A nota guarda data e hora: vai até o fim do dia
	if (ate) nos([[contrato, 'a.DATA_CADASTRO <= :ate'], [nota, 'nf.DATA_CADASTRO < DATE_ADD(:ate, INTERVAL 1 DAY)']], 'ate', ate);
	const n = (chave) => Math.max(0, Number(q[chave]) || 0);
	if (proprio) nos([[contrato, 'a.VENDEDOR = :proprio'], [nota, 'nf.VEND1 = :proprio']], 'proprio', proprio);
	if (n('vendedor_contrato')) nos([[contrato, 'a.VENDEDOR = :vendedor_contrato'], [nota, 'nf.VEND1 = :vendedor_contrato']], 'vendedor_contrato', n('vendedor_contrato'));
	if (n('vendedor_cliente')) nos([[contrato, 'cl.VENDEDOR = :vendedor_cliente'], [nota, 'cl.VENDEDOR = :vendedor_cliente']], 'vendedor_cliente', n('vendedor_cliente'));
	if (n('periodico')) nos([[contrato, '(po.PERIODICO_ID = :periodico OR so.PERIODICO_ID = :periodico)']], 'periodico', n('periodico'));
	if (n('status')) nos([[contrato, 'a.STATUS = :status']], 'status', n('status'));
	if (n('curso')) nos([[contrato, 'a.LIG_ID_CURSO = :curso']], 'curso', n('curso'));
	const produtos = base.lista(q.produtos);
	const servicos = base.lista(q.servicos);
	if (produtos.length) nos([[contrato, 'po.PRODUTO IN (:produtos)']], 'produtos', produtos);
	if (servicos.length) nos([[contrato, 'so.SERVICO IN (:servicos)'], [nota, 'ms.SERVICO IN (:servicos)']], 'servicos', servicos);

	const comItens = produtos.length || servicos.length;
	const comNotas = !n('periodico') && !n('status') && !n('curso') && !produtos.length;
	const contatos = `CONCAT(cl.CODIGO, ' - ', TRIM(cl.NOME)) AS cliente, TRIM(cl.EMAIL_FISCAL) AS email_fiscal, TRIM(cl.EMAIL) AS email, TRIM(cl.TELEFONE_COM) AS telefone_comercial, TRIM(cl.TELEFONE_RES) AS telefone_residencial`;
	const sql = `SELECT DISTINCT a.CODIGO AS codigo, 'CONTRATO' AS origem, ${c.DATA('a.DATA_CADASTRO')} AS data_cadastro, ${contatos},
			NULLIF(po.EDICAO_INICIAL_ID, 0) AS edicao_inicial, NULLIF(a.LIG_ID_CURSO, 0) AS curso_codigo, ${pedagogico ? 'TRIM(cu.DESCRICAO)' : 'NULL'} AS curso,
			COALESCE(CONCAT(TRIM(sg.NOME), ' / ', TRIM(se.APLICACAO)), TRIM(ed.DESCRICAO)) AS descricao, ${codigoNome('a.VENDEDOR', 'vo.NOME')} AS vendedor_contrato, ${codigoNome('cl.VENDEDOR', 'vc.NOME')} AS vendedor_cliente,
			${codigoNome('a.STATUS', 'st.DESCRICAO')} AS status, ${comItens ? codigoNome('po.PRODUTO', 'pp.DESCRICAO') : 'NULL'} AS produto, so.SERVICO AS servico
		FROM ${PRI()}.cad_orca a
		LEFT JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = a.CODIGO
		LEFT JOIN ${PRI()}.ser_orca so ON so.ORCAMENTO = a.CODIGO
		LEFT JOIN ${PUB()}.cad_serv se ON se.CODIGO = so.SERVICO
		LEFT JOIN ${PUB()}.cad_sgru sg ON sg.CODIGO = se.GRUPO
		LEFT JOIN ${PUB()}.cad_prod ed ON ed.CODIGO = po.EDICAO_INICIAL_ID
		LEFT JOIN ${PUB()}.cad_prod pp ON pp.CODIGO = po.PRODUTO
		LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = a.CLIENTE
		LEFT JOIN ${PUB()}.cad_vend vo ON vo.CODIGO = a.VENDEDOR
		LEFT JOIN ${PUB()}.cad_vend vc ON vc.CODIGO = cl.VENDEDOR
		LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = a.STATUS
		${pedagogico ? `LEFT JOIN ${require('../../../utils/banco_empresa').banco('pedagogico')}.curso cu ON cu.ID_CURSO = a.LIG_ID_CURSO` : ''}
		WHERE ${contrato.join(' AND ')}
		${comNotas ? `UNION SELECT nf.NUMERO_NF, 'NOTA DE SERVICO', ${c.DATA('nf.DATA_CADASTRO')}, ${contatos}, NULL, NULL, NULL, CONCAT(TRIM(sg.NOME), ' / ', TRIM(se.APLICACAO)), ${codigoNome('nf.VEND1', 'vo.NOME')},
			${codigoNome('cl.VENDEDOR', 'vc.NOME')}, NULL, NULL, ms.SERVICO
		FROM ${PRI()}.cad_nf nf JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
		JOIN ${PRI()}.mvto_servicos ms ON ms.CHAVE_MVTO = nf.CODIGO JOIN ${PUB()}.cad_serv se ON se.CODIGO = ms.SERVICO JOIN ${PUB()}.cad_sgru sg ON sg.CODIGO = se.GRUPO
		LEFT JOIN ${PUB()}.cad_vend vo ON vo.CODIGO = nf.VEND1 LEFT JOIN ${PUB()}.cad_vend vc ON vc.CODIGO = cl.VENDEDOR WHERE ${nota.join(' AND ')}` : ''}`;
	return { sql, repl };
}

async function listar(q, acesso) {
	await base.exigirEstrutura();
	const pedagogico = await base.temPedagogico();
	const { sql, repl } = montar(q, { ...acesso, pedagogico });
	const [{ total }] = await c.b.consultar(`SELECT COUNT(*) AS total FROM (${sql}) x`, repl);
	const pedido = q.limit === undefined ? LIMITE_TELA : Number(q.limit) || 0;
	const limite = pedido > 0 ? Math.min(pedido, 500) : LIMITE;
	const linhas = await c.b.consultar(`${sql} ORDER BY data_cadastro, codigo LIMIT ${limite} OFFSET ${Math.max(0, parseInt(q.offset, 10) || 0)}`, repl);
	const numericas = Object.keys(COLUNAS).filter((k) => COLUNAS[k].tipo === 'numero');
	return {
		total: Number(total), limite: LIMITE, cortado: pedido <= 0 && Number(total) > LIMITE,
		data: linhas.map((l) => ({ ...l, origem: l.origem === 'CONTRATO' ? 'Contrato' : 'Nota de serviço', ...Object.fromEntries(numericas.map((k) => [k, Number(l[k]) || ''])) })),
	};
}

async function cursos() {
	if (!await base.temPedagogico()) return [];
	return c.b.consultar(`SELECT ID_CURSO AS codigo, TRIM(DESCRICAO) AS nome FROM ${require('../../../utils/banco_empresa').banco('pedagogico')}.curso ORDER BY DESCRICAO`);
}

module.exports = { COLUNAS, montar, listar, cursos };
