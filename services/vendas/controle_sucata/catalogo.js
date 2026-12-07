const t = require('./tabelas');

/*
 * Catálogos do Controle de Sucata: campos do filtro avançado (CAMPOS, compilados por utils/filtro_avancado.js) e as
 * colunas da grid (COLUNAS).
 *
 * Os campos usam os apelidos da lista (consulta.js): ls = lancamento_sucata, nf = cad_nf do faturamento, cc = cad_clie do
 * lançamento. O resto (vendedor, usuário, empresa, títulos) vem por subconsulta, para não mudar o FROM da lista.
 */

const BAIXADO = "VALOR_PAGO > 0 AND DATA_PGTO IS NOT NULL AND DATA_PGTO > '0000-00-00'";
const TITULOS = (bd, filtro = '1 = 1') => `((SELECT COUNT(*) FROM ${bd.FIN}.ct_pagar WHERE LANCAMENTO_SUCATA_ID = ls.ID AND ${filtro})
	+ (SELECT COUNT(*) FROM ${bd.FIN}.ct_receb WHERE LANCAMENTO_SUCATA_ID = ls.ID AND ${filtro}))`;
const VENCIMENTO = 'COALESCE(ls.DATA_VENCIMENTO_ALTERADO, ls.DATA_VENCIMENTO_ORIGINAL)';

/** Campos do filtro avançado. `bd` = { PRI, PUB, FIN } (nomes dos bancos da empresa). */
function campos(bd) {
	const nomeVend = (col) => `(SELECT TRIM(v.APELIDO) FROM ${bd.PUB}.cad_vend v WHERE v.CODIGO = ${col})`;
	return {
		tipo_documento: { rotulo: 'Tipo de documento', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'ls.TIPO_DOCUMENTO' },
		movimento: { rotulo: 'Débito/crédito', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'ls.TIPO_MOVIMENTO' },
		aceite: { rotulo: 'Aceito', grupo: 'Situação', tipo: 'sn', sql: "IF(ls.ACEITE = 'S', 'S', 'N')" },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'lista', sql: 'ls.EMPRESA_ID' },
		id: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'ls.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', sql: 'ls.DESCRICAO' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: 'ls.OBSERVACAO' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Datas', tipo: 'data', sql: 'DATE(ls.DATA_LANCAMENTO)' },
		data_faturamento: { rotulo: 'Data do faturamento', grupo: 'Datas', tipo: 'data', sql: 'ls.DATA_FATURAMENTO' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: VENCIMENTO },
		vencimento_original: { rotulo: 'Vencimento original', grupo: 'Datas', tipo: 'data', sql: 'ls.DATA_VENCIMENTO_ORIGINAL' },
		vencimento_alterado: {
			rotulo: 'Vencimento alterado', grupo: 'Datas', tipo: 'sn', ajuda: 'O vencimento foi mudado depois do lançamento.',
			sql: "IF(ls.DATA_VENCIMENTO_ALTERADO IS NOT NULL AND ls.DATA_VENCIMENTO_ORIGINAL IS NOT NULL AND ls.DATA_VENCIMENTO_ALTERADO <> ls.DATA_VENCIMENTO_ORIGINAL, 'S', 'N')",
		},
		quantidade: { rotulo: 'Quantidade', grupo: 'Valores', tipo: 'numero', sql: 'ls.QUANTIDADE' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ls.VALOR' },
		valor_cotacao: { rotulo: 'Cotação', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ls.VALOR_COTACAO' },
		utilizar_cotacao: { rotulo: 'Valor pela cotação', grupo: 'Valores', tipo: 'sn', ajuda: 'Valor calculado por quantidade × cotação.', sql: "IF(ls.UTILIZAR_COTACAO = 'N', 'N', 'S')" },
		cliente_codigo: { rotulo: 'Código do cliente', grupo: 'Cliente', tipo: 'numero', sql: 'ls.CLIENTE_ID' },
		cliente: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cc.NOME' },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cc.CIDADE' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cc.ESTADO' },
		vendedor_codigo: { rotulo: 'Código do vendedor', grupo: 'Vendedor', tipo: 'numero', sql: 'ls.USUARIO_VENDEDOR_ID' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Vendedor', tipo: 'texto', sql: nomeVend('ls.USUARIO_VENDEDOR_ID') },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', sql: nomeVend('ls.USUARIO_ID') },
		numero_nf: { rotulo: 'Número do faturamento', grupo: 'Faturamento', tipo: 'texto', sql: 'nf.NUMERO_NF' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', sql: 'nf.PEDIDO' },
		tem_financeiro: { rotulo: 'Com conta a pagar/receber', grupo: 'Financeiro', tipo: 'sn', sql: `IF(${TITULOS(bd)} > 0, 'S', 'N')` },
		financeiro_baixado: { rotulo: 'Com título baixado', grupo: 'Financeiro', tipo: 'sn', sql: `IF(${TITULOS(bd, BAIXADO)} > 0, 'S', 'N')` },
	};
}

/** Opções das listas do filtro avançado (as empresas vêm já limitadas às liberadas ao usuário). */
function opcoes(empresas = []) {
	const de = (o) => Object.entries(o).map(([valor, texto]) => ({ valor, texto }));
	return { tipo_documento: de(t.TIPOS_DOCUMENTO), movimento: de(t.MOVIMENTOS), empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.texto })) };
}

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Lançamentos diretos não aceitos', definicao: { op: 'E', itens: [{ campo: 'tipo_documento', operador: 'em', valor: [t.LANCAMENTO_DIRETO] }, { campo: 'aceite', operador: 'nao' }] } },
	{ nome: 'Com vencimento alterado', definicao: { op: 'E', itens: [{ campo: 'vencimento_alterado', operador: 'sim' }] } },
	{ nome: 'Sem conta a pagar/receber', definicao: { op: 'E', itens: [{ campo: 'tem_financeiro', operador: 'nao' }] } },
];

/*
 * Colunas da grid do Controle de Sucata: as do desktop (empresa, datas de faturamento e lançamento, vencimento,
 * faturamento, tipo, vendedor, cliente, débito/crédito, quantidade, valor, saldo, aceite, usuário e data/hora) mais a
 * descrição e a cotação. Só a data ordena (o saldo é corrido).
 */
function colunas() {
	return {
		vencimento: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, fixa: true, dado: 'vencimento', ordem: 'data' },
		tipo_documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'documento', padrao: true, dado: 'tipo_documento_nome' },
		cliente: { rotulo: 'Cliente', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'cliente_texto' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'descricao' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'faturamento' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Valores', tipo: 'quantidade', padrao: true, dado: 'quantidade' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor' },
		saldo: { rotulo: 'Saldo (qtd.)', grupo: 'Valores', tipo: 'quantidade', padrao: true, dado: 'saldo' },
		aceite: { rotulo: 'Aceite', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'aceite' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Lançamento', tipo: 'texto', dado: 'vendedor_nome' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', dado: 'data_lancamento' },
		data_faturamento: { rotulo: 'Data do faturamento', grupo: 'Faturamento', tipo: 'data', dado: 'data_faturamento' },
		vencimento_original: { rotulo: 'Vencimento original', grupo: 'Lançamento', tipo: 'data', dado: 'vencimento_original' },
		valor_cotacao: { rotulo: 'Cotação (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_cotacao' },
		titulos: { rotulo: 'Financeiro', grupo: 'Situação', tipo: 'titulos', dado: 'titulos' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', dado: 'empresa_nome' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', dado: 'pedido' },
		data_hora: { rotulo: 'Lançado em', grupo: 'Lançamento', tipo: 'texto', dado: 'data_hora' },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', dado: 'usuario_nome' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', dado: 'observacao' },
		id: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', dado: 'id' },
	};
}

module.exports = { campos, opcoes, colunas, ATALHOS };
