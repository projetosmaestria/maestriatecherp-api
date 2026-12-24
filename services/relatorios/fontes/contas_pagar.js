const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const helper = require('../../../utils/helper.util');
const filtrosPagar = require('../../../controllers/financeiro/contas_pagar_filtros');
const c = require('./comum');

/*
 * Fonte "Contas a pagar" do gerador de relatórios: um título por linha (financeiro.ct_pagar). O acesso é o da tela: 115.01,
 * empresas liberadas, fornecedores do colaborador, origem do título e aprovação (condicoesVisibilidade de contas_pagar.js).
 * Títulos agrupados em outro ficam de fora, a menos que o relatório peça.
 */

// O controller é lido na hora do uso: ele carrega boa parte do financeiro
const tela = () => require('../../../controllers/financeiro/contas_pagar');
const FIN = () => bancoEmpresa.banco('financeiro');
const doFornecedor = (expr) => `(SELECT ${expr} FROM ${c.PUB()}.cad_forn f WHERE f.CODIGO = ct_pagar.FORNECEDOR)`;

// Pago como na listagem (SQL_PAGO): com valor pago, ou quitado só com desconto
const PAGO = "(IFNULL(ct_pagar.VALOR_PAGO, 0) > 0 OR (IFNULL(ct_pagar.DESCONTO, 0) = IFNULL(ct_pagar.VALOR, 0) AND ct_pagar.DATA_PGTO > '1900-01-01'))";
const SITUACOES = { pago: 'Pago', agrupado: 'Agrupado', perdido: 'Perdido', vencido: 'Vencido', vence_hoje: 'Vence hoje', aberto: 'A vencer' };
const SITUACAO = `CASE WHEN ${PAGO} THEN 'pago' WHEN ct_pagar.AGRUP_DESTINO > 0 THEN 'agrupado' WHEN ct_pagar.INADIMPLENCIA > '1900-01-01' THEN 'perdido'
	WHEN ct_pagar.VENCIMENTO > '1900-01-01' AND ct_pagar.VENCIMENTO < CURDATE() THEN 'vencido' WHEN ct_pagar.VENCIMENTO = CURDATE() THEN 'vence_hoje' ELSE 'aberto' END`;
const ATRASO = `IF(NOT ${PAGO} AND ct_pagar.VENCIMENTO > '1900-01-01' AND ct_pagar.VENCIMENTO < CURDATE(), DATEDIFF(CURDATE(), ct_pagar.VENCIMENTO), NULL)`;

function campos() {
	const t = filtrosPagar.colunas();
	const daTela = (chave, extra = {}) => c.texto(t[chave].rotulo, t[chave].grupo, t[chave].sql, extra);
	const rateio = 'O do título. Em título com rateio, o valor inteiro fica nele.';
	return {
		codigo: { rotulo: 'Código', grupo: 'Título', tipo: 'numero', sql: 'ct_pagar.CODIGO', agrupa: false },
		empresa: c.empresa('Título', 'ct_pagar.FILIAL'),
		documento: c.texto('Documento', 'Título', c.limpo('ct_pagar.DOCUMENTO'), { vazio: 'Sem documento' }),
		parcela: c.texto('Parcela', 'Título', 'ct_pagar.PARCELA', { agrupa: false }),
		situacao: c.texto('Situação', 'Título', c.casos(SITUACAO, SITUACOES), { chave: SITUACAO }),
		aprovado: c.sn('Aprovado para pagamento', 'Título', "IF(ct_pagar.LIBERADO_PAGAMENTO = 'S', 'S', 'N')"),
		aceite: c.sn('Aceite', 'Título', "IF(ct_pagar.ACEITE = 'S', 'S', 'N')"),
		do_faturamento: c.sn('Gerado por faturamento (nota)', 'Título', "IF(ct_pagar.CHAVE_MVTO > 0, 'S', 'N')"),
		numero_nf: { rotulo: 'Número da nota', grupo: 'Título', tipo: 'numero', vazio: 'Sem nota', sql: `(SELECT n.NUMERO_NF FROM ${c.PRI()}.cad_nf n WHERE n.CODIGO = ct_pagar.CHAVE_MVTO AND ct_pagar.CHAVE_MVTO > 0)` },
		transacao: daTela('transacao', { vazio: 'Sem transação' }),
		historico: daTela('historico', { agrupa: false }),

		fornecedor: c.vinculo('Fornecedor', 'Fornecedor', 'ct_pagar.FORNECEDOR', doFornecedor(c.nomeFornecedor('f')), 'Sem fornecedor', { distintos: 'Fornecedores' }),
		fornecedor_razao: c.texto('Razão social', 'Fornecedor', doFornecedor(c.limpo('f.RAZAO_SOCIAL')), { agrupa: false }),
		fornecedor_documento: daTela('fornecedor_documento', { vazio: 'Sem CNPJ/CPF' }),
		fornecedor_cidade: daTela('fornecedor_cidade', { vazio: 'Sem cidade' }),
		fornecedor_uf: c.texto('UF do fornecedor', 'Fornecedor', doFornecedor(c.limpo('f.ESTADO')), { vazio: 'Sem UF' }),
		chave_pix: daTela('chave_pix', { agrupa: false }),

		plano_financeiro: daTela('plano_financeiro', { chave: 'NULLIF(ct_pagar.CENTRO_CUSTO, 0)', vazio: 'Sem plano financeiro', ajuda: rateio }),
		centro_custo: daTela('centro_custo', { chave: 'NULLIF(ct_pagar.DEPART, 0)', vazio: 'Sem centro de custo', ajuda: rateio }),
		tipo_pagamento: daTela('tipo_pagamento', { chave: 'NULLIF(ct_pagar.TIPO_PAGAMENTO, 0)', vazio: 'Sem tipo de pagamento' }),
		projeto: daTela('projeto', { chave: 'NULLIF(ct_pagar.ID_PROJETO, 0)', vazio: 'Sem projeto', ajuda: rateio }),
		comprador: daTela('comprador', { chave: 'NULLIF(ct_pagar.COMPRADOR, 0)', vazio: 'Sem comprador' }),

		vencimento: c.data('Vencimento', 'ct_pagar.VENCIMENTO'),
		data_lancamento: c.data('Lançamento', 'ct_pagar.DATA_LANCAMENTO'),
		data_pagamento: c.data('Pagamento', 'ct_pagar.DATA_PGTO'),
		competencia: c.texto('Competência', 'Datas', c.limpo('ct_pagar.COMPETENCIA'), {
			vazio: 'Sem competência', ordenaPelaChave: true, chave: "NULLIF(CONCAT(RIGHT(TRIM(ct_pagar.COMPETENCIA), 4), '-', LEFT(TRIM(ct_pagar.COMPETENCIA), 2)), '-')",
		}),

		valor: c.moeda('Valor', 'Valores', 'ct_pagar.VALOR'),
		valor_aberto: c.moeda('Valor em aberto', 'Valores', `IF(${PAGO}, 0, ct_pagar.VALOR)`, { ajuda: 'Valor dos títulos ainda não pagos, sem juros nem desconto.' }),
		valor_pago: c.moeda('Valor pago', 'Valores', 'ct_pagar.VALOR_PAGO'),
		desconto: c.moeda('Desconto', 'Valores', 'ct_pagar.DESCONTO'),
		juros: c.moeda('Juros', 'Valores', 'ct_pagar.JUROS'),
		dias_atraso: { rotulo: 'Dias em atraso', grupo: 'Valores', tipo: 'numero', sql: ATRASO, medida: ATRASO, somar: false, agrupa: false, ajuda: 'Só dos títulos vencidos e não pagos.' },
	};
}

function filtros() {
	const situacao = { rotulo: 'Situação', grupo: 'Título', tipo: 'lista', valorTexto: true, sql: SITUACAO };
	return Object.defineProperties({ situacao }, Object.getOwnPropertyDescriptors(filtrosPagar.campos()));
}

async function listas(req) {
	let resposta = {};
	await filtrosPagar.catalogo(req, { json: (r) => { resposta = r; }, status: () => ({ json: () => {} }) });
	const r = c.doCatalogo(resposta.campos);
	r.listas.filial = await c.soLiberadas(req, r.listas.filial);
	r.listas.situacao = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));
	if (r.disponiveis) r.disponiveis.add('situacao');
	return r;
}

async function acesso(req) {
	const pagar = tela();
	const { consultar } = pagar._cadastro.PERMISSAO;
	if (!(await helper.verificarPermissao(consultar, req.userId))) return c.negado('consultar contas a pagar', pagar.CAMINHO_PERMISSAO, 'Consultar', consultar);
	const { condicoes, aviso } = await pagar.condicoesVisibilidade(req);
	return { onde: [c.semAnd(await filiais.condicao(req, 'ct_pagar.FILIAL')), ...condicoes].filter(Boolean), aviso: (await c.avisoEmpresas(req)) || aviso };
}

module.exports = {
	chave: 'contas_pagar', nome: 'Contas a pagar', modulo: 'Financeiro', nivel: 'título',
	descricao: 'Títulos a pagar e pagos, com fornecedor, classificação e valores.',
	registro: ['ct_pagar.CODIGO'],
	inicial: { colunas: ['fornecedor', 'documento', 'vencimento', 'situacao', 'valor'], totais: [{ campo: 'valor', funcao: 'soma' }] },
	datas: {
		vencimento: { rotulo: 'Vencimento', sql: 'ct_pagar.VENCIMENTO' },
		data_lancamento: { rotulo: 'Lançamento', sql: 'ct_pagar.DATA_LANCAMENTO' },
		data_pagamento: { rotulo: 'Pagamento', sql: 'ct_pagar.DATA_PGTO' },
	},
	opcoes: { incluir_agrupados: { rotulo: 'Incluir títulos agrupados em outro', ajuda: 'O título que os substituiu já está no relatório: com os dois, o valor soma em dobro.' } },
	de: () => `${FIN()}.ct_pagar`,
	condicoes: (opcoes = {}) => (opcoes.incluir_agrupados === 'S' ? [] : ['IFNULL(ct_pagar.AGRUP_DESTINO, 0) = 0']),
	campos, filtros, listas, acesso, SITUACOES,
};
