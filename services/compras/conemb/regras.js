/*
 * Regras puras da importação CONEMB (sem banco), tiradas do desktop (uFrmImportacaoArquivoConemb.pas, btnGravarClick):
 * movimentos do conhecimento (mvto_cte), parcelas do contas a pagar, documento do título e as colunas da cad_nf.
 */

class ErroConemb extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pad = (v, n) => String(v).padStart(n, '0');
const inteiro = (v) => {
	const n = parseInt(v, 10);
	return Number.isInteger(n) && n > 0 ? n : 0;
};

/*
 * Movimentos do CT-e na ordem do desktop: o peso (produto, KG, com a alíquota do ICMS) e cada componente do frete com
 * valor (serviços numerados a partir de 1). "OUTROS VALORES" leva o valor do ICMS, como o desktop sempre gravou.
 */
const COMPONENTES = [
	['frete_peso', 'FRETE PESO'],
	['frete_valor', 'FRETE VALOR'],
	['valor_icms', 'OUTROS VALORES', true],
	['pedagio', 'PEDAGIO'],
	['ademe', 'GRIS/ADEME'],
	['sec_cat', 'SEC/CAT'],
	['itr', 'ITR'],
	['despacho', 'DESPACHO'],
];

function movimentos(c) {
	const lista = [];
	if (Number(c.peso) > 0) {
		lista.push({ ITEM: 1, ENT_SAI: 'X', TIPO: 'P', ITEM_UNIDCTE: 'KG', PRODUTO: 'PESO BASE DE CALCULO', VALOR_UNITARIO: Number(c.peso), CARGACTE: 0, ALIQ_ICMS: Number(c.aliquota_icms) || 0 });
	}
	let item = 0;
	for (const [campo, produto, comAliquota] of COMPONENTES) {
		if (!(Number(c[campo]) > 0)) continue;
		item += 1;
		lista.push({ ITEM: item, ENT_SAI: 'X', TIPO: 'S', ITEM_UNIDCTE: '', PRODUTO: produto, VALOR_UNITARIO: Number(c[campo]), CARGACTE: 0, ALIQ_ICMS: comAliquota ? Number(c.aliquota_icms) || 0 : 0 });
	}
	return lista;
}

/** Soma dias a uma data AAAA-MM-DD. */
function somarDias(iso, dias) {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + Number(dias || 0));
	return d.toISOString().slice(0, 10);
}

/** Soma meses como o IncMonth do Delphi (31/01 + 1 mês = 28 ou 29/02). */
function somarMeses(iso, meses) {
	const [a, m, d] = iso.split('-').map(Number);
	const total = (m - 1) + Number(meses || 0);
	const ano = a + Math.floor(total / 12);
	const mes = ((total % 12) + 12) % 12;
	const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
	return `${ano}-${pad(mes + 1, 2)}-${pad(Math.min(d, ultimo), 2)}`;
}

/**
 * Parcelas do contas a pagar pela forma de pagamento (desktop): a 1ª vence na emissão + dias da 1ª parcela; as outras
 * a cada intervalo — em meses quando o intervalo é múltiplo de 30, senão em dias. Valor dividido igualmente, com o
 * resto na última (o desktop não arredondava os centavos).
 */
function parcelas({ total, forma, emissao }) {
	const qtde = inteiro(forma && forma.parcelas);
	if (!qtde || !(Number(total) > 0)) return [];
	const base = r2(Number(total) / qtde);
	const intervalo = Number(forma.intervalo) || 0;
	const lista = [];
	let vencimento = somarDias(emissao, Number(forma.dias_entrada) || 0);
	for (let p = 1; p <= qtde; p++) {
		const valor = p === qtde ? r2(Number(total) - base * (qtde - 1)) : base;
		lista.push({ parcela: p, vencimento, valor });
		vencimento = intervalo % 30 === 0 ? somarMeses(vencimento, intervalo / 30) : somarDias(vencimento, intervalo);
	}
	return lista;
}

/** Documento do título como o desktop: SERIE-000000123 + 01-03 (parcela-total). */
function documento(serieNome, numero, parcela, total) {
	return `${String(serieNome || '').trim()}-${pad(Number(numero) || 0, 9)}${pad(parcela, 2)}-${pad(total, 2)}`.slice(0, 30);
}

/** Competência MM/AAAA da data. */
const competencia = (iso) => `${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}`;

/**
 * Confere os dados do faturamento (rodapé "Dados do faturamento" do desktop). `ctx` traz o que já foi lido do banco:
 * { empresaLiberada, transacao, serie, fornecedor, vendedor, plano, forma, tipoPagamento, centro, remetente }.
 * Devolve a lista de problemas (vazia = ok).
 */
function conferirDados(dados, ctx) {
	const erros = [];
	if (!dados.empresa) erros.push('Escolha a empresa.');
	else if (!ctx.empresaLiberada) erros.push(`A empresa ${dados.empresa} não está ativa ou não está liberada para você.`);
	if (!ctx.transacao) erros.push('Escolha uma transação de entrada de conhecimento de transporte (tipo H) ativa da empresa.');
	if (!ctx.serie) erros.push('Escolha uma série da transação.');
	if (!ctx.fornecedor) erros.push('Escolha o fornecedor (emitente) ativo.');
	if (!ctx.vendedor) erros.push('Escolha o vendedor/comprador.');
	if (dados.remetente && !ctx.remetente) erros.push('O fornecedor (embarcador) não foi encontrado.');
	if (dados.centro_custo && !ctx.centro) erros.push('O centro de custo não foi encontrado ou está inativo.');
	if (ctx.transacao && ctx.transacao.gera_financeiro) {
		if (!ctx.plano) erros.push('A transação gera financeiro: escolha o plano de contas (analítico e ativo).');
		if (!ctx.forma) erros.push('A transação gera financeiro: escolha a forma de pagamento.');
		if (!ctx.tipoPagamento) erros.push('A transação gera financeiro: escolha o tipo de pagamento (ativo).');
	}
	return erros;
}

/**
 * Colunas da cad_nf do conhecimento (TConhecimentoTransporte + TNotaFiscal.salvar). Correções do desktop: o endereço
 * vai cada campo na sua coluna (o desktop gravava o bairro no número, o número na cidade e a cidade no bairro), o plano
 * financeiro vai em CENTRO_CUSTO e o centro de custo em DEPART (o desktop punha o centro de custo em CENTRO_CUSTO).
 */
function colunasNota({ c, dados, transacao, serie, forma, endereco, emitente, remetente, usuarioId, agora }) {
	return {
		FILIAL: dados.empresa,
		NUMERO_NF: c.numero,
		SERIE: serie.codigo,
		TRANSACAO: transacao.codigo,
		VEND1: dados.vendedor,
		CLI_FOR: 'F',
		CODIGO_CLI_FOR: dados.fornecedor,
		TOTAL_NF: r2(c.valor_frete),
		TOTAL_PRODUTOS: 0,
		VALOR_FRETE: r2(c.valor_frete),
		FRETE: c.condicao_frete === 'CIF' ? 'C' : 'F',
		TABELA: 'C',
		DATA_EMISSAO: c.emissao,
		DATA_SAIDA_ENTRADA: c.emissao,
		DATA_CADASTRO: agora,
		COMPETENCIA: competencia(c.emissao),
		CENTRO_CUSTO: dados.plano || 0,
		DEPART: dados.centro_custo || 0,
		QTDE_PARCELAS: forma ? inteiro(forma.parcelas) : 0,
		DIAS_PRIMEIRA: forma ? Number(forma.dias_entrada) || 0 : 0,
		INTERVALO_PARCELAS: forma ? Number(forma.intervalo) || 0 : 0,
		BASE_ICMS: r2(c.base_icms),
		VALOR_ICMS: r2(c.valor_icms),
		CHAVE_NFE: c.chave_cte || '',
		CANCELADA: 'N',
		SITUACAO_NFE: 'N',
		ATUALIZAR_CUSTO_MEDIO: 'N',
		USUARIO_FATURAMENTO_ID: usuarioId || 0,
		PEDIDO: 0,
		NF_DEVOLVIDA: 0,
		INDICE_MOEDA: 1,
		ENDERECO_CLI_FOR: endereco.endereco,
		NUMERO_CLI_FOR: endereco.numero,
		COMPLEMENTO_CLI_FOR: endereco.complemento,
		BAIRRO_CLI_FOR: endereco.bairro,
		CIDADE_CLI_FOR: endereco.cidade,
		ESTADO_CLI_FOR: endereco.estado,
		CEP_CLI_FOR: endereco.cep,
		CODIGO_IBGE_CLI_FOR: endereco.ibge,
		ID_EMITENTE: emitente || dados.fornecedor,
		ID_REMETENTE: remetente || dados.remetente || 0,
		CODIGO_NUMERO_CHAVE_CTE: String(c.numero),
	};
}

/** Texto do conhecimento no resultado, como o toString do desktop: "SERIE - 000001234". */
const rotulo = (serieNome, numero) => `${String(serieNome || '').trim()} - ${pad(Number(numero) || 0, 9)}`;

module.exports = { ErroConemb, r2, inteiro, movimentos, parcelas, documento, competencia, somarDias, somarMeses, conferirDados, colunasNota, rotulo };
