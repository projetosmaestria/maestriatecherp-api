/*
 * Regras puras da guia GNRE gerada pelo faturamento (sem banco, para os testes): imposto e valor da guia, referência,
 * situação e validação dos dados. Levantamento e decisões de 24/12/2026 em docs/gnre/01_levantamento.md.
 */

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const IMPOSTOS = { ICMS: 'ICMS-ST', DIFAL: 'DIFAL', ICMS_FCP: 'ICMS-ST + FCP' };
// gnre.PERIODO_REFERENCIA_APURACAO, os mesmos códigos do leiaute do portal
const PERIODOS = { 0: 'Mensal', 1: '1ª quinzena', 2: '2ª quinzena', 3: '1º decêndio', 4: '2º decêndio', 5: '3º decêndio' };
const AUXILIARES = {
	receita: { coluna: 'RECEITA_GNRE_ID', tabela: 'receitas_gnre', nome: 'Receita' },
	documento: { coluna: 'DOCUMENTO_GNRE_ID', tabela: 'documentos_gnre', nome: 'Documento de origem' },
	produto: { coluna: 'PRODUTO_GNRE_ID', tabela: 'produtos_gnre', nome: 'Produto' },
	detalhamento: { coluna: 'DETALHAMENTO_GNRE_ID', tabela: 'detalhamentos_gnre', nome: 'Detalhamento' },
};

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const r2 = (v) => Math.round(num(v) * 100) / 100;

/** Data AAAA-MM-DD que existe no calendário ('' quando não). */
function dataValida(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t && t > '1900-01-01' ? t : '';
}

/** Valor da guia pelo cálculo da transação (transacoes.CALCULO_GUIA_GNRE), como o PgtoSubstTribut.pas do desktop. */
function valorDaGuia(calculo, nota) {
	if (calculo === 'ICMS') return r2(nota.valor_icms_st);
	if (calculo === 'DIFAL') return r2(nota.valor_difal);
	if (calculo === 'ICMS_FCP') return r2(num(nota.valor_icms_st) + num(nota.valor_fcp));
	return 0;
}

/** Por que a nota não gera guia ('' = gera). O desktop saía sem avisar. */
function motivoSemGuia(nota) {
	if (texto(nota.cli_for).toUpperCase() !== 'C') return 'A guia GNRE só é gerada para notas de cliente.';
	if (texto(nota.cancelada).toUpperCase() === 'S') return 'O faturamento está cancelado.';
	if (['C', 'D'].includes(texto(nota.situacao_nfe).toUpperCase())) return 'A NF-e desta nota foi cancelada ou denegada.';
	const calculo = texto(nota.calculo).toUpperCase();
	if (!IMPOSTOS[calculo]) return 'A transação desta nota não calcula a guia GNRE (Cadastros > Transações, campo "Calcular a guia GNRE").';
	if (!(valorDaGuia(calculo, nota) > 0)) return `A nota não tem valor de ${IMPOSTOS[calculo]} para a guia GNRE.`;
	return '';
}

/**
 * Situação da guia pelo retorno do portal: 402 autorizada; 400/401 na fila; outro código com envio = rejeitada.
 * O XML de envio é gravado antes da resposta: sem código nem recibo, o envio ficou sem retorno (não dá para consultar).
 */
function situacao(g) {
	const codigo = texto(g.codigo_retorno);
	if (codigo === '402') return 'AUTORIZADA';
	if (codigo === '400' || codigo === '401') return 'PROCESSANDO';
	if (codigo && codigo !== '0') return 'REJEITADA';
	if (texto(g.recibo)) return 'PROCESSANDO';
	return num(g.enviada) ? 'SEM_RESPOSTA' : 'NAO_TRANSMITIDA';
}
const SITUACOES = { NAO_TRANSMITIDA: 'Não transmitida', SEM_RESPOSTA: 'Enviada, sem resposta do portal', PROCESSANDO: 'Em processamento no portal', AUTORIZADA: 'Autorizada', REJEITADA: 'Rejeitada' };

// O ambiente não tem coluna própria: a guia de testes leva esta marca no fim da descrição do retorno
const MARCA_TESTES = ' (ambiente de testes)';
const emTestes = (g) => texto(g.descricao_retorno).endsWith(MARCA_TESTES.trim());

/** Por que os dados da guia não podem mudar ('' = podem). */
function motivoSemAlterar(g) {
	const s = situacao(g);
	if (s === 'AUTORIZADA' && !emTestes(g)) return 'A guia já foi autorizada pelo Portal GNRE e não pode mais ser alterada.';
	if (s === 'PROCESSANDO') return 'A guia está em processamento no Portal GNRE. Consulte o resultado antes de alterar.';
	return '';
}

/** UFs que não recebem a GNRE pelo serviço do portal (rejeição 201), como no desktop. */
const UFS_SEM_SERVICO = { SP: 'Emita a guia no portal da Sefaz-SP (DARE-SP)', ES: 'Emita a guia no portal da Sefaz-ES' };

/** Por que a guia não pode ser transmitida agora ('' = pode). `producao`: ambiente dos parâmetros. */
function motivoSemTransmitir(g, uf, producao) {
	if (UFS_SEM_SERVICO[uf]) return `${uf} não aceita a GNRE pela transmissão eletrônica. ${UFS_SEM_SERVICO[uf]} e baixe a conta a pagar normalmente.`;
	const s = situacao(g);
	if (s === 'AUTORIZADA') return emTestes(g) && producao ? '' : 'A guia já foi autorizada pelo Portal GNRE.';
	if (s === 'PROCESSANDO') return 'A guia está em processamento no Portal GNRE. Consulte a situação.';
	// 403 só é gravado pelo desktop, e também quando a guia ainda está pendente no portal
	if (texto(g.codigo_retorno) === '403' && texto(g.recibo)) return 'Consulte a situação antes de transmitir de novo: o portal pode ainda estar processando esta guia.';
	return '';
}

function motivoSemConsultar(g) {
	if (!texto(g.recibo)) return 'A guia não tem recibo do Portal GNRE. Transmita a guia primeiro.';
	return situacao(g) === 'AUTORIZADA' ? 'A guia já foi autorizada pelo Portal GNRE.' : '';
}

function motivoSemImprimir(g) {
	if (situacao(g) !== 'AUTORIZADA') return 'A guia só pode ser impressa depois de autorizada pelo Portal GNRE.';
	return texto(g.recibo) ? '' : 'A guia não tem o recibo do Portal GNRE para buscar o PDF.';
}

/**
 * O que gravar na guia a partir do resultado do lote: { codigo, descricao, autorizada } ou null quando a resposta é um erro
 * da consulta (recibo não encontrado, ambiente diferente...) e não diz nada sobre a guia.
 */
function retornoDaGuia(resultado) {
	const { codigo, descricao, guia } = resultado;
	if (guia && guia.situacao === '0') return { codigo: '402', descricao: descricao || 'Lote processado com sucesso', autorizada: true };
	if (guia && ['1', '2', '3'].includes(guia.situacao)) {
		const motivo = guia.motivos[0];
		const lista = guia.motivos.map((x) => `${x.codigo ? `${x.codigo} - ` : ''}${x.descricao}${x.campo ? ` (campo ${x.campo})` : ''}`).join('; ');
		const proprio = motivo && /^\d{3}$/.test(motivo.codigo) && !['400', '401', '402', '403'].includes(motivo.codigo) ? motivo.codigo : '404';
		return { codigo: proprio, descricao: lista || (guia.situacao === '3' ? 'Erro de comunicação do portal com a UF. Transmita de novo.' : descricao || 'Guia recusada sem motivo informado'), autorizada: false };
	}
	if (codigo === '404') return { codigo: '404', descricao: descricao || 'Erro no processamento do lote. Transmita de novo.', autorizada: false };
	if (['400', '401', '402', '403'].includes(codigo) || (guia && guia.situacao === '4')) {
		return { codigo: codigo === '400' ? '400' : '401', descricao: codigo === '402' ? 'O portal ainda não devolveu a guia. Consulte de novo.' : descricao || 'Lote em processamento', autorizada: false };
	}
	return null;
}

/** Referência sugerida pela data de emissão (o desktop usava o vencimento). */
function referenciaDaEmissao(emissao) {
	const d = dataValida(emissao);
	return d ? { mes: Number(d.slice(5, 7)), ano: Number(d.slice(0, 4)) } : { mes: null, ano: null };
}

/**
 * Normaliza os dados da guia vindos da tela: { dados, erros }. Só entram os campos que vieram no corpo (parcial), ou
 * todos (parcial = false) com o padrão de `base`.
 */
function normalizarGuia(corpo, base = {}) {
	const erros = [];
	const pegar = (k) => (corpo && corpo[k] !== undefined ? corpo[k] : base[k]);
	const dados = {};
	dados.tipo_imposto = texto(pegar('tipo_imposto')).toUpperCase();
	if (!IMPOSTOS[dados.tipo_imposto]) erros.push('Escolha o imposto da guia.');
	for (const k of Object.keys(AUXILIARES)) dados[k] = num(pegar(k)) > 0 ? num(pegar(k)) : null;
	dados.transmitir_ie = texto(pegar('transmitir_ie')).toUpperCase() === 'S' ? 'S' : 'N';
	dados.periodo = texto(pegar('periodo')) || '0';
	if (!PERIODOS[dados.periodo]) erros.push('Escolha o período da apuração.');
	const mes = pegar('mes_referencia');
	const ano = pegar('ano_referencia');
	dados.mes_referencia = num(mes) || null;
	dados.ano_referencia = num(ano) || null;
	if (!Number.isInteger(num(mes)) || num(mes) < 1 || num(mes) > 12) erros.push('Informe o mês de referência (1 a 12).');
	if (!Number.isInteger(num(ano)) || num(ano) < 2000 || num(ano) > 2099) erros.push('Informe o ano de referência com 4 dígitos.');
	const despacho = pegar('data_despacho');
	dados.data_despacho = texto(despacho) ? dataValida(despacho) || null : null;
	if (texto(despacho) && !dados.data_despacho) erros.push('A data do despacho aduaneiro é inválida.');
	return { dados, erros };
}

/** Competência MM/AAAA do vencimento, como o desktop grava em ct_pagar. */
const competencia = (vencimento) => `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}`;

/** Padrões por UF: { linhas, erros }. Uma linha por UF, porque a busca é pela UF da nota. */
function normalizarPadroes(lista) {
	const erros = [];
	const linhas = [];
	const vistas = new Set();
	for (const [i, item] of (Array.isArray(lista) ? lista : []).entries()) {
		const uf = texto(item && item.uf).toUpperCase();
		const onde = UFS.includes(uf) ? uf : `linha ${i + 1}`;
		if (!UFS.includes(uf)) erros.push(`Padrões por UF, ${onde}: escolha a UF.`);
		else if (vistas.has(uf)) erros.push(`Padrões por UF: a UF ${uf} está repetida.`);
		vistas.add(uf);
		const imposto = texto(item && item.tipo_imposto).toUpperCase() || 'ICMS';
		if (!IMPOSTOS[imposto]) erros.push(`Padrões por UF, ${onde}: imposto inválido.`);
		const linha = { uf, tipo_imposto: imposto, transmitir_ie: texto(item && item.transmitir_ie).toUpperCase() === 'S' ? 'S' : 'N' };
		for (const k of Object.keys(AUXILIARES)) linha[k] = num(item && item[k]) > 0 ? num(item[k]) : null;
		linhas.push(linha);
	}
	return { linhas, erros };
}

module.exports = {
	UFS, IMPOSTOS, PERIODOS, AUXILIARES, SITUACOES, MARCA_TESTES, num, texto, r2, dataValida, valorDaGuia, motivoSemGuia, situacao, emTestes, motivoSemAlterar,
	motivoSemTransmitir, motivoSemConsultar, motivoSemImprimir, retornoDaGuia,
	referenciaDaEmissao, normalizarGuia, normalizarPadroes, competencia,
};
