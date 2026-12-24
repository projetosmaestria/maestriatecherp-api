const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const devolucao = require('../../fiscal/tributacao/devolucao');
const calcDevolucao = require('../../fiscal/tributacao/calculo/devolucao');
const nucleo = require('../../financeiro/nota_nucleo');
const regras = require('./regras');
const { ErroNotaSaida, MODELOS } = require('./conferencia');

/*
 * Apoio da tela "Nota de saída" do SAX Web (etapa 2b do faturamento de saída, docs/faturamento_saida/02_nota_saida_manual.md).
 * Só leitura:
 *   opcoes({ filial })       GET /faturamentos/saida/opcoes — empresas liberadas, transações de saída que a nota manual
 *                            faz (V/O/D/L, liberadas ao vendedor, sem integração obrigatória) com as séries e a numeração
 *                            de cada uma, a UF e a presença da empresa e as moedas (com "Utiliza múltiplas moedas")
 *   itensDevolucao(nota)     GET /faturamentos/saida/devolucao/:nota — itens da nota de origem com o saldo que ainda pode
 *                            ser devolvido (as outras devoluções da mesma origem já descontadas)
 */

const { num, texto, sn } = regras;

async function empresasDoUsuario(req) {
	const condicao = req ? await filiais.condicao(req, 'FILIAL') : '';
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), RAZAO_SOCIAL, '')) AS NOME, ESTADO, INDICADOR_PRESENCA
		FROM ${b.PRI()}.empresas WHERE 1 = 1${condicao} ORDER BY FILIAL`, {});
	return linhas.map((e) => ({ codigo: num(e.FILIAL), nome: texto(e.NOME), uf: texto(e.ESTADO).toUpperCase(), presenca: num(e.INDICADOR_PRESENCA) }));
}

/** Série no formato da tela, com a numeração pela configuração (nota_nucleo.regraNumero). */
function serieDaTela(s) {
	const modo = texto(s.NUM_AUTO) || '0';
	const r = nucleo.regraNumero({ numAuto: modo, ultNf: s.ULT_NF });
	return {
		codigo: num(s.CODIGO), nome: texto(s.NOME), serie: texto(s.SERIE), modelo: texto(s.MODELO), modelo_nome: MODELOS[texto(s.MODELO)] || '',
		num_auto: modo, numero: r.numero || null, numero_editavel: ['2', '3'].includes(modo), numero_obrigatorio: modo === '3',
	};
}

async function nomes(sql, codigos) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(sql, { lista }).catch(() => []);
	return new Map(linhas.map((l) => [num(l.CODIGO), texto(l.NOME)]));
}

async function opcoes({ filial = 0 } = {}, { req } = {}) {
	const empresas = await empresasDoUsuario(req);
	const escolhida = num(filial) || (empresas[0] && empresas[0].codigo) || 0;
	if (num(filial) && !empresas.some((e) => e.codigo === escolhida)) {
		throw new ErroNotaSaida(404, 'Empresa não encontrada.', [`Empresa ${filial} não encontrada ou não liberada para você em Colaboradores > Liberação de filial.`]);
	}
	const par = (await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}).catch(() => []))[0] || {};
	const multiplasMoedas = sn(par.UTILIZA_MULTIPLAS_MOEDAS);
	// Rastreabilidade da NF-e digitada no item (Parâmetros do sistema > Lotes e séries)
	const rastreabilidade = sn(par.INFORMAR_RASTREABILIDADE_VENDAS);
	const moedas = multiplasMoedas
		? (await b.consultar(`SELECT ID, DESCRICAO FROM ${b.PRI()}.moedas WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`, {}).catch(() => []))
			.map((m) => ({ id: num(m.ID), descricao: texto(m.DESCRICAO) }))
		: [];
	if (!escolhida) return { empresas, filial: 0, transacoes: [], moedas, multiplas_moedas: multiplasMoedas, rastreabilidade };

	const liberadas = req ? await transacaoVenda.liberadasAoVendedor(req, escolhida) : null;
	const linhas = liberadas && !liberadas.length ? [] : await b.consultar(`SELECT * FROM ${b.PRI()}.transacoes
		WHERE FILIAL = :filial AND ENT_SAI = 'S' AND IFNULL(ATIVA, 'S') <> 'N' AND TIPO IN (:tipos)
		  AND IFNULL(INTEGRACAO, '') <> 'O'${liberadas ? ' AND CODIGO IN (:liberadas)' : ''}
		ORDER BY NOME, CODIGO`, { filial: escolhida, tipos: Object.keys(regras.TIPOS), ...(liberadas ? { liberadas } : {}) });
	const series = await b.consultar(`SELECT CODIGO, NOME, SERIE, MODELO, NUM_AUTO, ULT_NF FROM ${b.PRI()}.series
		WHERE FILIAL = :filial AND MODELO IN (:modelos) ORDER BY NOME, CODIGO`, { filial: escolhida, modelos: Object.keys(MODELOS) });
	const porCodigo = new Map(series.map((s) => [num(s.CODIGO), serieDaTela(s)]));
	const [planos, setores, centros, projetos] = await Promise.all([
		nomes(`SELECT CODIGO, NOME FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:lista)`, linhas.map((t) => t.CENTRO_CUSTO)),
		nomes(`SELECT CODIGO, NOME FROM ${b.PRI()}.setores WHERE CODIGO IN (:lista)`, linhas.map((t) => t.SETOR)),
		nomes(`SELECT CODIGO, NOME FROM ${b.PRI()}.centro_custo WHERE CODIGO IN (:lista)`, linhas.map((t) => t.DEPART)),
		nomes(`SELECT ID_PROJETO AS CODIGO, DESCRICAO AS NOME FROM ${b.PUB()}.projeto WHERE ID_PROJETO IN (:lista)`, linhas.map((t) => t.PROJETO_ID)),
	]);
	const vinculo = (mapa, codigo) => (num(codigo) ? { codigo: num(codigo), nome: mapa.get(num(codigo)) || '' } : null);
	const transacoes = linhas.map((t) => ({
		codigo: num(t.CODIGO), nome: texto(t.NOME), tipo: texto(t.TIPO).toUpperCase(), tipo_nome: regras.TIPOS[texto(t.TIPO).toUpperCase()] || '',
		cli_for: texto(t.CLI_FOR).toUpperCase() || 'C', tipo_pessoa: texto(t.TIPO_PESSOA).toUpperCase(),
		produtos: sn(t.PRODUTOS), servicos: sn(t.SERVICOS), gera_financeiro: sn(t.GERA_FINANCEIRO), gera_credito: texto(t.GERA_CREDITO).toUpperCase() || 'NAO_GERAR',
		referenciar: sn(t.REFERENCIAR), transmitir_automatico: sn(t.TRANSMITE_SEFAZ_AUTOMATICAMENTE), impostos_digitados: sn(t.TRANSF_IMPOSTOS),
		// Efeito da cortesia, da garantia e do repasse direto no valor, no estoque e na comissão
		situacoes: regras.situacoesDaTransacao(t),
		plano: vinculo(planos, t.CENTRO_CUSTO), setor: vinculo(setores, t.SETOR), centro_custo: vinculo(centros, t.DEPART),
		projeto: vinculo(projetos, t.PROJETO_ID), atividade: num(t.ATIVIDADE_ID) || null,
		series: [1, 2, 3, 4, 5].map((n) => porCodigo.get(num(t[`SERIE${n}`]))).filter(Boolean),
	}));
	return { empresas, filial: escolhida, transacoes, moedas, multiplas_moedas: multiplasMoedas, rastreabilidade };
}

/** Itens da nota de origem com o saldo que ainda pode ser devolvido (na unidade do item). */
async function itensDevolucao(codigo, { req } = {}) {
	const [n] = await b.consultar(`SELECT n.CODIGO, n.FILIAL, n.NUMERO_NF, n.CLI_FOR, n.CODIGO_CLI_FOR, n.CANCELADA, n.DATA_SAIDA_ENTRADA, n.TOTAL_NF,
		TRIM(s.NOME) AS SERIE_NOME,
		(SELECT t.ENT_SAI FROM ${b.PRI()}.transacoes t WHERE t.CODIGO = n.TRANSACAO ORDER BY (t.FILIAL = n.FILIAL) DESC LIMIT 1) AS ENT_SAI
		FROM ${b.PRI()}.cad_nf n LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE WHERE n.CODIGO = :codigo`, { codigo: num(codigo) });
	if (!n || (req && !(await filiais.liberada(req, num(n.FILIAL))))) {
		throw new ErroNotaSaida(404, 'Nota não encontrada.', [`A nota ${codigo} não foi encontrada ou é de uma empresa não liberada para você.`]);
	}
	const linhas = await b.consultar(`SELECT mp.ITEM, mp.PRODUTO, mp.UNIDADE, mp.CFOP, TRIM(p.DESCRICAO) AS DESCRICAO, p.CONTR_LOTE_SERIE
		FROM ${b.PRI()}.mvto_produtos mp LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = mp.PRODUTO
		WHERE mp.CHAVE_MVTO = :nota AND mp.TIPO = 'F' AND mp.CANCELADA <> 'S' ORDER BY mp.ITEM`, { nota: num(n.CODIGO) });
	const origens = await devolucao.carregarOrigens({ empresaId: num(n.FILIAL) },
		linhas.map((l) => ({ produto: num(l.PRODUTO), quantidade: 0, origem: { nota: num(n.CODIGO), item: num(l.ITEM) } })),
		{ notaOrigem: num(n.CODIGO) });
	const itens = linhas.map((l, i) => {
		const o = origens[i] && origens[i].origem;
		const s = o ? calcDevolucao.saldo(o) : { quantidadeOrigem: 0, devolvida: 0, saldo: 0 };
		const quantidade = o ? o.quantidade : 0;
		return {
			item: num(l.ITEM), produto: num(l.PRODUTO), descricao: texto(l.DESCRICAO), unidade: texto(l.UNIDADE), cfop: texto(l.CFOP),
			lote_serie: sn(l.CONTR_LOTE_SERIE), quantidade: s.quantidadeOrigem, devolvida: s.devolvida, saldo: s.saldo,
			valor_unitario: o ? regras.arred(o.valorUnitario, 6) : 0,
			desconto_unitario: o && quantidade > 0 ? regras.arred(o.desconto / quantidade, 6) : 0,
		};
	});
	return {
		nota: {
			codigo: num(n.CODIGO), filial: num(n.FILIAL), numero: num(n.NUMERO_NF), serie: texto(n.SERIE_NOME), cli_for: texto(n.CLI_FOR).toUpperCase(),
			codigo_cli_for: num(n.CODIGO_CLI_FOR), cancelada: texto(n.CANCELADA).toUpperCase() === 'S', entrada: texto(n.ENT_SAI).toUpperCase() === 'E',
			data: n.DATA_SAIDA_ENTRADA, total: num(n.TOTAL_NF),
		},
		itens,
	};
}

module.exports = { opcoes, itensDevolucao, serieDaTela };
