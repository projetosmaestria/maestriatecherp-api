const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const filtrosReceber = require('../../../controllers/financeiro/contas_receber_filtros');

/*
 * Fonte "Contas a receber" do gerador de relatórios: um título por linha (financeiro.ct_receb). Os campos aproveitam o
 * catálogo da listagem (contas_receber_filtros.js) e o acesso é o da tela: 102.01, empresas liberadas, vendedor ou
 * departamento, origem do título e baixados ocultos (acessoRecebimentos/condicaoAcesso de contas_receber.js).
 * Títulos agrupados em outro ficam de fora, para não somar duas vezes, a menos que o relatório peça.
 */

const P = () => bancoEmpresa.prefixo();
// O controller é lido na hora do uso: ele carrega boa parte do financeiro
const tela = () => require('../../../controllers/financeiro/contas_receber');

const dataSql = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const doCliente = (expr) => `(SELECT ${expr} FROM ${P()}_publico.cad_clie c WHERE c.CODIGO = ct_receb.CLIENTE)`;
const BAIXADO = "(IFNULL(ct_receb.VALOR_PAGO, 0) > 0 OR ct_receb.DATA_PGTO > '1900-01-01')";

const SITUACOES = {
	recebido: 'Recebido', agrupado: 'Agrupado', perdido: 'Perdido', cartorio: 'Em cartório', caucao: 'Em caução', descontado: 'Descontado',
	vencido: 'Vencido', vence_hoje: 'Vence hoje', aberto: 'A vencer',
};
// A mesma ordem de situacaoDe() em contas_receber.js
const SITUACAO = `CASE WHEN ${BAIXADO} THEN 'recebido' WHEN ct_receb.AGRUP_DESTINO > 0 THEN 'agrupado' WHEN ct_receb.INADIMPLENCIA > '1900-01-01' THEN 'perdido'
	WHEN ct_receb.CARTORIO > '1900-01-01' THEN 'cartorio' WHEN ct_receb.CAUCAO > '1900-01-01' THEN 'caucao' WHEN ct_receb.DATA_DESCONTO > '1900-01-01' THEN 'descontado'
	WHEN ct_receb.VENCIMENTO > '1900-01-01' AND ct_receb.VENCIMENTO < CURDATE() THEN 'vencido' WHEN ct_receb.VENCIMENTO = CURDATE() THEN 'vence_hoje' ELSE 'aberto' END`;
const SITUACAO_TEXTO = `CASE ${SITUACAO} ${Object.entries(SITUACOES).map(([k, t]) => `WHEN '${k}' THEN '${t}'`).join(' ')} END`;
const ATRASO = `IF(NOT ${BAIXADO} AND ct_receb.VENCIMENTO > '1900-01-01' AND ct_receb.VENCIMENTO < CURDATE(), DATEDIFF(CURDATE(), ct_receb.VENCIMENTO), NULL)`;

function campos() {
	const c = filtrosReceber.colunas();
	const texto = (chave, extra = {}) => ({ rotulo: c[chave].rotulo, grupo: c[chave].grupo, tipo: 'texto', sql: c[chave].sql, ...extra });
	const data = (rotulo, coluna, grupo = 'Datas') => ({ rotulo, grupo, tipo: 'data', sql: `DATE_FORMAT(${dataSql(coluna)}, '%Y-%m-%d')`, data: dataSql(coluna), vazio: 'Sem data' });
	const moeda = (rotulo, coluna, extra = {}) => ({ rotulo, grupo: 'Valores', tipo: 'moeda', sql: coluna, medida: coluna, agrupa: false, ...extra });
	const sn = (chave) => ({ rotulo: c[chave].rotulo, grupo: c[chave].grupo, tipo: 'sn', sql: c[chave].sql });
	return {
		codigo: { rotulo: 'Código', grupo: 'Título', tipo: 'numero', sql: 'ct_receb.CODIGO', agrupa: false },
		empresa: {
			rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', chave: 'ct_receb.FILIAL', vazio: 'Sem empresa',
			sql: `(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) FROM ${P()}_principal.empresas e WHERE e.FILIAL = ct_receb.FILIAL)`,
		},
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', sql: "NULLIF(TRIM(ct_receb.DOCUMENTO), '')", vazio: 'Sem documento' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', sql: 'ct_receb.PARCELA', agrupa: false },
		situacao: { rotulo: 'Situação', grupo: 'Título', tipo: 'texto', sql: SITUACAO_TEXTO, chave: SITUACAO },
		numero_nf: {
			rotulo: 'Número da nota', grupo: 'Título', tipo: 'numero', vazio: 'Sem nota',
			sql: `(SELECT n.NUMERO_NF FROM ${P()}_principal.cad_nf n WHERE n.CODIGO = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0)`,
		},
		serie: texto('serie', { chave: 'NULLIF(ct_receb.SERIE, 0)', vazio: 'Sem série' }),
		num_bloqueto: { rotulo: 'Bloqueto', grupo: 'Título', tipo: 'texto', sql: "NULLIF(TRIM(ct_receb.NUM_BLOQUETO), '')", agrupa: false },
		historico: texto('historico', { agrupa: false }),
		provisao: sn('provisao'),
		parcial: sn('parcial'),
		antecipado: sn('antecipado'),

		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: doCliente("COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO))"), chave: 'NULLIF(ct_receb.CLIENTE, 0)', vazio: 'Sem cliente' },
		cliente_documento: texto('cliente_documento', { vazio: 'Sem CNPJ/CPF' }),
		cliente_cidade: texto('cliente_cidade', { vazio: 'Sem cidade' }),
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', sql: doCliente("NULLIF(TRIM(c.ESTADO), '')"), vazio: 'Sem UF' },
		cliente_telefone: texto('cliente_telefone', { agrupa: false }),
		rede: {
			rotulo: 'Rede/grupo do cliente', grupo: 'Cliente', tipo: 'texto', chave: `NULLIF(${doCliente('c.REDE_GRUPO')}, 0)`, vazio: 'Sem rede/grupo',
			sql: `(SELECT TRIM(r.NOME) FROM ${P()}_publico.redes_grupos r WHERE r.CODIGO = ${doCliente('c.REDE_GRUPO')})`,
		},

		vendedor: texto('vendedor', { chave: 'NULLIF(ct_receb.VENDEDOR, 0)', vazio: 'Sem vendedor' }),
		plano_financeiro: texto('plano_financeiro', { chave: 'NULLIF(ct_receb.CENTRO_CUSTO, 0)', vazio: 'Sem plano financeiro' }),
		centro_custo: texto('centro_custo', { chave: 'NULLIF(ct_receb.DEPART, 0)', vazio: 'Sem centro de custo' }),
		tipo_recebimento: texto('tipo_recebimento', { chave: 'NULLIF(ct_receb.TIPO_RECEBIMENTO, 0)', vazio: 'Sem tipo de recebimento' }),
		forma_pagamento: texto('forma_pagamento', { vazio: 'Sem forma de pagamento' }),
		projeto: texto('projeto', { chave: 'NULLIF(ct_receb.ID_PROJETO, 0)', vazio: 'Sem projeto' }),

		vencimento: data('Vencimento', 'ct_receb.VENCIMENTO'),
		data_lancamento: data('Lançamento', 'ct_receb.DATA_LANCAMENTO'),
		data_pagamento: data('Recebimento', 'ct_receb.DATA_PGTO'),
		competencia: {
			rotulo: 'Competência', grupo: 'Datas', tipo: 'texto', sql: "NULLIF(TRIM(ct_receb.COMPETENCIA), '')", vazio: 'Sem competência',
			chave: "NULLIF(CONCAT(RIGHT(TRIM(ct_receb.COMPETENCIA), 4), '-', LEFT(TRIM(ct_receb.COMPETENCIA), 2)), '-')", ordenaPelaChave: true,
		},
		promessa: data('Promessa do título', 'ct_receb.PROMESSADEPAGAMENTO'),
		data_desconto: data('Data do desconto', 'ct_receb.DATA_DESCONTO'),

		valor: moeda('Valor', 'ct_receb.VALOR'),
		valor_aberto: moeda('Valor em aberto', `IF(${BAIXADO}, 0, ct_receb.VALOR)`, { ajuda: 'Valor dos títulos ainda não recebidos, sem juros nem desconto.' }),
		valor_pago: moeda('Valor recebido', 'ct_receb.VALOR_PAGO'),
		desconto: moeda('Desconto', 'ct_receb.DESCONTO'),
		juros: moeda('Juros', 'ct_receb.JUROS'),
		acrescimo: moeda('Acréscimo', 'ct_receb.ACRESCIMO'),
		dias_atraso: { rotulo: 'Dias em atraso', grupo: 'Valores', tipo: 'numero', sql: ATRASO, medida: ATRASO, somar: false, agrupa: false, ajuda: 'Só dos títulos vencidos e não recebidos.' },
	};
}

/** Os campos do filtro avançado da listagem mais a situação (na tela ela é um filtro fixo). */
function filtros() {
	const situacao = { rotulo: 'Situação', grupo: 'Título', tipo: 'lista', valorTexto: true, sql: SITUACAO };
	return Object.defineProperties({ situacao }, Object.getOwnPropertyDescriptors(filtrosReceber.campos()));
}

/** Opções das listas do filtro, com a lista de empresas só com as liberadas. */
async function listas(req) {
	let resposta = {};
	await filtrosReceber.catalogo(req, { json: (r) => { resposta = r; }, status: () => ({ json: () => {} }) });
	const saida = {};
	for (const c of resposta.campos || []) if (c.opcoes) saida[c.campo] = c.opcoes;
	const liberadas = await filiais.permitidas(req);
	if (liberadas && saida.filial) saida.filial = saida.filial.filter((o) => liberadas.includes(Number(o.valor)));
	saida.situacao = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));
	return { listas: saida, disponiveis: resposta.campos ? new Set(['situacao', ...resposta.campos.map((c) => c.campo)]) : null };
}

async function acesso(req) {
	const receber = tela();
	const regra = await receber.acessoRecebimentos(req);
	if (!regra.permitido) return { negado: receber.avisoPermissao('consultar o contas a receber', receber.PERMISSAO.consultar), permissao: receber.PERMISSAO.consultar.codigo };
	const onde = [await filiais.condicao(req, 'ct_receb.FILIAL'), receber.condicaoAcesso(regra, 'ct_receb')]
		.map((s) => s.replace(/^ AND /, '')).filter(Boolean);
	const liberadas = await filiais.permitidas(req);
	return { onde, aviso: liberadas && !liberadas.length ? 'Nenhuma empresa está liberada para você, por isso o relatório sai vazio.' : null };
}

module.exports = {
	chave: 'contas_receber', nome: 'Contas a receber', modulo: 'Financeiro', nivel: 'título',
	descricao: 'Títulos a receber e recebidos, com cliente, classificação e valores.',
	registro: ['ct_receb.CODIGO'],
	inicial: { colunas: ['cliente', 'documento', 'vencimento', 'situacao', 'valor'], totais: [{ campo: 'valor', funcao: 'soma' }] },
	datas: {
		vencimento: { rotulo: 'Vencimento', sql: 'ct_receb.VENCIMENTO' },
		data_lancamento: { rotulo: 'Lançamento', sql: 'ct_receb.DATA_LANCAMENTO' },
		data_pagamento: { rotulo: 'Recebimento', sql: 'ct_receb.DATA_PGTO' },
	},
	opcoes: { incluir_agrupados: { rotulo: 'Incluir títulos agrupados em outro', ajuda: 'O título que os substituiu já está no relatório: com os dois, o valor soma em dobro.' } },
	de: () => `${bancoEmpresa.banco('financeiro')}.ct_receb`,
	condicoes: (opcoes = {}) => (opcoes.incluir_agrupados === 'S' ? [] : ['IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0']),
	campos, filtros, listas, acesso, SITUACOES,
};
