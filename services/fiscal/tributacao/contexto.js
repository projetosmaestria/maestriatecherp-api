const banco = require('./banco');
const codigos = require('./codigos');

/*
 * Cabeçalho fiscal da operação: quem é a origem e o destino, consumidor final, presença e frete
 * (levantamento 05_cabecalho_gravacao_testes.md, seção 1; NF.pas DadosCliente l. 13398 e DadosFornecedor l. 16355).
 *
 * Regra de inversão (NF.pas l. 6846 e repetições):
 *   invertida = (entrada e não devolução) ou (saída e devolução)
 *   - venda, outras saídas, transferência, exportação: empresa → parceiro
 *   - compra, outras entradas, importação: parceiro → empresa
 *   - devolução de venda (entrada): empresa → cliente (repete o sentido da venda para achar as mesmas regras)
 *   - devolução de compra (saída): fornecedor → empresa, exceto empresa do Simples devolvendo a fornecedor fora do
 *     Simples (OS 783, l. 16355), em que a empresa é a origem
 * Diferença do desktop (erro corrigido, levantamento 05 item 3): na entrada de cliente o desktop usava o regime da
 * EMPRESA como regime da origem; aqui o regime da origem é sempre o de quem é a origem.
 */

const simples = (regime) => String(regime || '').trim().toUpperCase() === 'S';
const letra = (v, padrao) => {
	const t = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
	return t ? t.charAt(0) : padrao;
};
const texto = (v) => String(v === null || v === undefined ? '' : v).trim();

/** Dados fiscais de uma pessoa (empresa, cliente ou fornecedor) no formato usado pelas regras. */
function pessoaFiscal(linha, { empresa = false } = {}) {
	if (!linha) return null;
	return {
		uf: texto(linha.ESTADO).toUpperCase(),
		suframa: texto(linha.SUFRAMA),
		atividade: letra(linha.ATIV_EMPR, 'U'),
		regime: texto(linha.REGIME_TRIBUT).toUpperCase() || 'S',
		contribuinte: letra(linha.CONTRIB, 'N'),
		fisicaJuridica: empresa ? 'J' : letra(linha.FIS_JUR, 'F'),
		ibge: Number(linha.COD_CIDADE_IBGE) || 0,
	};
}

/**
 * Monta o cabeçalho fiscal. Puro (sem banco).
 * @param {object} p
 * @param {object} p.empresa linha de `principal.empresas` (FILIAL, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB,
 *   COD_CIDADE_IBGE, INDICADOR_PRESENCA, FRETE, TIPO_DESC_TRIBUT, REGIME_TRIBUT_SERVICO)
 * @param {object} p.parceiro linha de `publico.cad_clie` ou `publico.cad_forn`
 * @param {'C'|'F'} p.tipoParceiro cliente ou fornecedor
 * @param {object} p.transacao linha de `principal.transacoes` (ID, CODIGO, TIPO, ENT_SAI, CLI_FOR, TRIBUT, TRANSF_IMPOSTOS)
 * @param {'S'|'N'} [p.consumidorFinal] informado pela tela; sem ele, o do cadastro
 * @param {number} [p.presenca] indPres da NF-e; sem ele, o do cliente (≠ −1) ou o da empresa
 * @param {number} [p.frete] modFrete da NF-e; sem ele, o do cliente ou o da empresa
 */
function montarCabecalho({ empresa, parceiro, tipoParceiro, transacao, consumidorFinal, presenca, frete }) {
	const tipo = letra(transacao && transacao.TIPO, 'V');
	const entSai = letra(transacao && transacao.ENT_SAI, 'S');
	const devolucao = tipo === 'D';
	const fEmpresa = pessoaFiscal(empresa, { empresa: true });
	const fParceiro = pessoaFiscal(parceiro);

	let invertida = (entSai === 'E' && !devolucao) || (entSai === 'S' && devolucao);
	// OS 783: empresa do Simples devolvendo a fornecedor fora do Simples → empresa é a origem
	const os783 = entSai === 'S' && devolucao && tipoParceiro === 'F' && simples(fEmpresa.regime) && !simples(fParceiro.regime);
	if (os783) invertida = false;

	const origem = invertida ? fParceiro : fEmpresa;
	const destino = invertida ? fEmpresa : fParceiro;

	// Consumidor final: cliente pelo CONSUMIDOR_FINAL, fornecedor pelo PARA_CONSUMO; na entrada de cliente o desktop força NÃO
	let cfCadastro;
	if (tipoParceiro === 'F') cfCadastro = letra(parceiro.PARA_CONSUMO, 'N');
	else cfCadastro = invertida ? 'N' : letra(parceiro.CONSUMIDOR_FINAL, 'N');
	const cf = consumidorFinal === 'S' || consumidorFinal === 'N' ? consumidorFinal : cfCadastro;

	// Presença: a informada; senão a do cliente (quando diferente de −1); senão a da empresa
	let indPres = presenca;
	if (indPres === undefined || indPres === null || indPres === '') {
		const doCliente = tipoParceiro === 'C' ? codigos.presencaDoIndice(parceiro.INDICADOR_PRESENCA) : null;
		indPres = doCliente !== null ? doCliente : codigos.presencaDoIndice(empresa.INDICADOR_PRESENCA);
	}
	indPres = indPres === null || indPres === undefined ? 0 : Number(indPres);

	// Frete: o informado; senão o do cliente; senão o da empresa; conhecimento de transporte é sempre FOB
	let modFrete = frete;
	if (modFrete === undefined || modFrete === null || modFrete === '') {
		const doCliente = tipoParceiro === 'C' ? codigos.freteDaLetra(parceiro.FRETE) : null;
		modFrete = doCliente !== null ? doCliente : codigos.freteDaLetra(empresa.FRETE);
	}
	if (tipo === 'H') modFrete = 1;
	modFrete = modFrete === null || modFrete === undefined ? 9 : Number(modFrete);

	// Consumidor final presencial sem frete: operação tratada como interna (uFuncoesRegrasImpostos l. 312 e 1185)
	const presencialSemFrete = cf === 'S' && indPres === 1 && modFrete === 9;
	const ufDestinoEfetiva = presencialSemFrete ? origem.uf : destino.uf;

	return {
		empresaId: Number(empresa.FILIAL),
		transacao: {
			id: Number(transacao && transacao.ID) || 0,
			codigo: Number(transacao && transacao.CODIGO) || 0,
			tipo,
			entSai,
			cliFor: letra(transacao && transacao.CLI_FOR, tipoParceiro),
			calculaTributos: letra(transacao && transacao.TRIBUT, 'S') === 'S',
			impostosDigitados: letra(transacao && transacao.TRANSF_IMPOSTOS, 'N') === 'S',
			// Devolução: frete, seguro e outras proporcionais do item de origem (decisão 1 da etapa 4)
			somarFreteDevolucao: letra(transacao && transacao.SOMAR_FRETE_DEVOLUCAO, 'N') === 'S',
		},
		tipoParceiro,
		parceiroId: Number(parceiro.CODIGO) || 0,
		clienteId: tipoParceiro === 'C' ? Number(parceiro.CODIGO) || 0 : 0,
		invertida,
		os783,
		origem,
		destino,
		empresa: {
			...fEmpresa,
			tipoDescontoTributos: letra(empresa.TIPO_DESC_TRIBUT, 'E'),
			regimeServico: texto(empresa.REGIME_TRIBUT_SERVICO).toUpperCase(),
		},
		consumidorFinal: cf,
		presenca: indPres,
		frete: modFrete,
		presencialSemFrete,
		ufDestinoEfetiva,
		interestadual: origem.uf !== '' && destino.uf !== '' && origem.uf !== destino.uf,
		importacao: entSai === 'E' && origem.uf === 'EX',
		exportacao: destino.uf === 'EX',
	};
}

const COLUNAS_EMPRESA = 'FILIAL, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB, COD_CIDADE_IBGE, INDICADOR_PRESENCA, FRETE, TIPO_DESC_TRIBUT, REGIME_TRIBUT_SERVICO';
const COLUNAS_CLIENTE = 'CODIGO, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB, FIS_JUR, COD_CIDADE_IBGE, CONSUMIDOR_FINAL, INDICADOR_PRESENCA, FRETE';
const COLUNAS_FORNECEDOR = 'CODIGO, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB, FIS_JUR, COD_CIDADE_IBGE, PARA_CONSUMO';

class ErroCalculo extends Error {
	constructor(mensagem, status = 422, detalhes = []) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

/** Transação de venda sem código, como o Delphi calculava o pedido (tipo 'V', código 0, saída para cliente). */
const TRANSACAO_VENDA_SEM_CODIGO = Object.freeze({ ID: 0, CODIGO: 0, NOME: '', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N' });

const digitos = (v) => String(v || '').replace(/\D/g, '');

/**
 * Lê no banco a empresa, o parceiro e a transação e monta o cabeçalho.
 * @param {object} entrada { empresa_id, cliente_id | cliente_cpfcnpj | fornecedor_id | fornecedor_cpfcnpj,
 *   transacao (código), consumidor_final, presenca, frete }
 * @param {object} [opcoes]
 * @param {object} [opcoes.transacaoPadrao] linha de transacoes usada quando a entrada não traz transação (só o
 *   adaptador do formato antigo; ver TRANSACAO_VENDA_SEM_CODIGO)
 */
async function carregarCabecalho(entrada, { transaction = null, transacaoPadrao = null } = {}) {
	const problemas = [];
	const empresaId = Number(entrada.empresa_id);
	const empresa = empresaId > 0
		? await banco.primeira(`SELECT ${COLUNAS_EMPRESA} FROM ${banco.PRI()}.empresas WHERE FILIAL = :id`, { id: empresaId }, transaction)
		: null;
	if (!empresa) problemas.push('Empresa não encontrada');

	let tipoParceiro = null;
	let parceiro = null;
	if (Number(entrada.cliente_id) > 0 || digitos(entrada.cliente_cpfcnpj)) {
		tipoParceiro = 'C';
		parceiro = Number(entrada.cliente_id) > 0
			? await banco.primeira(`SELECT ${COLUNAS_CLIENTE} FROM ${banco.PUB()}.cad_clie WHERE CODIGO = :id`, { id: Number(entrada.cliente_id) }, transaction)
			: await banco.primeira(`SELECT ${COLUNAS_CLIENTE} FROM ${banco.PUB()}.cad_clie WHERE REPLACE(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', ''), ' ', '') = :doc ORDER BY CODIGO LIMIT 1`, { doc: digitos(entrada.cliente_cpfcnpj) }, transaction);
		if (!parceiro) problemas.push('Cliente não encontrado');
	} else if (Number(entrada.fornecedor_id) > 0 || digitos(entrada.fornecedor_cpfcnpj)) {
		tipoParceiro = 'F';
		parceiro = Number(entrada.fornecedor_id) > 0
			? await banco.primeira(`SELECT ${COLUNAS_FORNECEDOR} FROM ${banco.PUB()}.cad_forn WHERE CODIGO = :id`, { id: Number(entrada.fornecedor_id) }, transaction)
			: await banco.primeira(`SELECT ${COLUNAS_FORNECEDOR} FROM ${banco.PUB()}.cad_forn WHERE REPLACE(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '-', ''), '/', ''), ' ', '') = :doc ORDER BY CODIGO LIMIT 1`, { doc: digitos(entrada.fornecedor_cpfcnpj) }, transaction);
		if (!parceiro) problemas.push('Fornecedor não encontrado');
	} else {
		problemas.push('Informe o cliente ou o fornecedor');
	}

	const codigoTransacao = Number(entrada.transacao);
	let transacao = null;
	if (!(codigoTransacao > 0)) {
		// Formato antigo do pedido (/pedido/imposto): sem transação, venda "V" com código 0, como o Delphi
		// (uImpostosPedido.pas l. 610-633); o CFOP fica vazio. O endpoint novo exige a transação.
		if (transacaoPadrao) transacao = { ...transacaoPadrao };
		else problemas.push('Informe a transação');
	} else if (empresa) {
		transacao = await banco.primeira(
			`SELECT ID, CODIGO, NOME, TIPO, ENT_SAI, CLI_FOR, TRIBUT, TRANSF_IMPOSTOS, SOMAR_FRETE_DEVOLUCAO FROM ${banco.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`,
			{ filial: empresaId, codigo: codigoTransacao }, transaction);
		if (!transacao) problemas.push(`Transação ${codigoTransacao} não encontrada na empresa ${empresaId}`);
	}

	if (entrada.presenca !== undefined && entrada.presenca !== null && entrada.presenca !== '' && !codigos.PRESENCA_NFE_VALIDOS.includes(Number(entrada.presenca))) {
		problemas.push('Indicador de presença inválido (use o código da NF-e: 0, 1, 2, 3, 4, 5 ou 9)');
	}
	if (entrada.frete !== undefined && entrada.frete !== null && entrada.frete !== '' && !codigos.FRETE_NFE_VALIDOS.includes(Number(entrada.frete))) {
		problemas.push('Modalidade do frete inválida (use o código da NF-e: 0, 1, 2, 3, 4 ou 9)');
	}
	if (problemas.length) throw new ErroCalculo('Não foi possível calcular os impostos', 422, problemas);

	const consumidorFinal = ['S', 'N'].includes(String(entrada.consumidor_final || '').toUpperCase()) ? String(entrada.consumidor_final).toUpperCase() : undefined;
	return montarCabecalho({
		empresa, parceiro, tipoParceiro, transacao, consumidorFinal,
		presenca: entrada.presenca === '' ? undefined : entrada.presenca,
		frete: entrada.frete === '' ? undefined : entrada.frete,
	});
}

const COLUNAS_PRODUTO = 'CODIGO, GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, TIPO, ORIGEM, CEST, PPB';

/** Dados do cadastro do produto usados pelas regras (Map código → linha). Produto inexistente fica fora do Map. */
async function carregarProdutos(codigosProdutos, { transaction = null } = {}) {
	const lista = [...new Set((codigosProdutos || []).map(Number).filter((c) => c > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await banco.consultar(`SELECT ${COLUNAS_PRODUTO} FROM ${banco.PUB()}.cad_prod WHERE CODIGO IN (:lista)`, { lista }, transaction);
	for (const l of linhas) {
		mapa.set(Number(l.CODIGO), {
			codigo: Number(l.CODIGO),
			grupo: Number(l.GRUPO) || 0,
			subgrupo: Number(l.SUBGRUPO) || 0,
			marca: Number(l.MARCA) || 0,
			classFiscal: Number(l.CLASS_FISCAL) || 0,
			tipo: Number(l.TIPO) || 0,
			origem: texto(l.ORIGEM).charAt(0) || '0',
			cest: texto(l.CEST),
			ppb: texto(l.PPB),
		});
	}
	return mapa;
}

module.exports = { montarCabecalho, carregarCabecalho, carregarProdutos, pessoaFiscal, ErroCalculo, TRANSACAO_VENDA_SEM_CODIGO };
