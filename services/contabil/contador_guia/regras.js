const darf = require('../../fiscal/darf_cbs/regras');
const boleto = require('../../financeiro/remessa_pagamento/boleto');

/*
 * Guias e impostos (docs/contador/01_decisoes.md, etapa 6, entrega 1): regras puras, sem banco. O banco guarda só ATIVA,
 * SUBSTITUIDA e CANCELADA; Recebida, Conta gerada e Paga saem do título, então a baixa, o estorno e a exclusão do título
 * (inclusive pelo desktop) já valem para a guia.
 */

const TIPOS = {
	DAS: 'DAS do Simples Nacional', PIS_COFINS: 'PIS e COFINS', IRPJ_CSLL: 'IRPJ e CSLL', IRRF: 'IRRF', INSS: 'INSS', FGTS: 'FGTS',
	ICMS: 'ICMS', ICMS_ST: 'ICMS ST', DIFAL_FCP: 'DIFAL e FCP', ISS: 'ISS', OUTRA: 'Outra guia',
};
const SITUACOES = { RECEBIDA: 'Recebida', GERADA: 'Conta gerada', PAGA: 'Paga', SUBSTITUIDA: 'Substituída', CANCELADA: 'Cancelada' };
const LIMITE = 10 * 1024 * 1024;
const DIAS_AVISO = 3;

class ErroGuia extends Error {
	constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
}

const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100 + 1e-7) / 100;
const br = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const mesBr = (d) => `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}`;
const moeda = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataValida = (v) => { const d = new Date(`${v}T00:00:00Z`); return /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
const nomeGuia = (g) => (g.tipo === 'OUTRA' && texto(g.descricao)) || TIPOS[g.tipo];

/**
 * Código de barras ou linha digitável da guia: tributo (44 ou 48 algarismos, começa com 8) ou boleto (44 ou 47).
 * Devolve { codigo (44), valor (nulo = o código não leva o valor) }; erro de digitação lança Error com o motivo.
 */
function lerCodigo(v) {
	const d = texto(v).replace(/\D/g, '');
	if (!d) throw new Error('Informe só os algarismos do código de barras.');
	if (d[0] !== '8') {
		let codigo;
		try { codigo = boleto.normalizarCodigo(d); } catch (e) { throw new Error('Código de barras inválido: confira os algarismos.'); }
		return { codigo, valor: boleto.dadosDoCodigoBarras(codigo).valor || null };
	}
	if (![44, 48].includes(d.length)) throw new Error(`O código de barras da guia tem 48 algarismos na linha digitável (foram informados ${d.length}).`);
	const codigo = darf.codigoBarras44(d);
	const dv = ['6', '7'].includes(codigo[2]) ? darf.modulo10 : darf.modulo11;
	if ((d.length === 48 && darf.linhaDigitavel(codigo) !== d) || dv(codigo.slice(0, 3) + codigo.slice(4)) !== Number(codigo[3])) throw new Error('Código de barras inválido: confira os algarismos.');
	return { codigo, valor: ['6', '8'].includes(codigo[2]) ? Number(codigo.slice(4, 15)) / 100 : null };
}

/** Linha digitável do código gravado, para copiar no banco. */
function linhaDigitavel(codigo) {
	if (!codigo) return '';
	return codigo[0] === '8' ? darf.linhaFormatada(darf.linhaDigitavel(codigo)) : boleto.codigoBarrasParaLinhaDigitavel(codigo);
}

/** Arquivo da guia: { nome, conteudo (base64 ou data URL) }, só PDF. */
function lerPdf(arquivo, limite = LIMITE) {
	const nome = texto(arquivo && arquivo.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
	const conteudo = Buffer.from(String((arquivo && arquivo.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64');
	if (!nome || !conteudo.length) return { erro: 'Escolha o PDF da guia.' };
	if (!/\.pdf$/i.test(nome) || !conteudo.slice(0, 1024).includes('%PDF')) return { erro: 'O arquivo da guia precisa ser um PDF.' };
	if (conteudo.length > limite) return { erro: `O PDF passa de ${Math.floor(limite / 1048576)} MB.` };
	return { nome: nome.length > 150 ? `${nome.slice(0, 146)}.pdf` : nome, conteudo };
}

/** Guia conferida a partir do corpo da requisição: { linha, pdf, erros }. */
function lerGuia(corpo = {}, limite = LIMITE) {
	const erros = [];
	const tipo = texto(corpo.tipo).toUpperCase();
	const mes = texto(corpo.competencia).slice(0, 7);
	const linha = {
		FILIAL: Number(corpo.filial) || 0, TIPO: tipo, DESCRICAO: tipo === 'OUTRA' ? texto(corpo.descricao) || null : null, COMPETENCIA: `${mes}-01`, VENCIMENTO: texto(corpo.vencimento),
		VALOR: r2(corpo.valor), CODIGO_BARRAS: null, OBSERVACAO: texto(corpo.observacao) || null,
	};
	if (!linha.FILIAL) erros.push('Escolha a empresa.');
	if (!Object.prototype.hasOwnProperty.call(TIPOS, tipo)) erros.push('Escolha o tipo da guia.');
	if (tipo === 'OUTRA' && !linha.DESCRICAO) erros.push('Informe o nome da guia.');
	if (linha.DESCRICAO && linha.DESCRICAO.length > 100) erros.push('O nome da guia tem até 100 caracteres.');
	if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) erros.push('Informe o mês da guia.');
	if (!dataValida(linha.VENCIMENTO)) erros.push('Informe o vencimento.');
	else if (linha.VENCIMENTO < linha.COMPETENCIA) erros.push('O vencimento não pode ser antes do mês da guia.');
	if (!(linha.VALOR > 0) || linha.VALOR > 999999999.99) erros.push('Informe o valor.');
	if (linha.OBSERVACAO && linha.OBSERVACAO.length > 500) erros.push('A observação tem até 500 caracteres.');
	if (texto(corpo.codigo_barras)) {
		try {
			const lido = lerCodigo(corpo.codigo_barras);
			linha.CODIGO_BARRAS = lido.codigo;
			if (lido.valor && linha.VALOR > 0 && r2(lido.valor) !== linha.VALOR) erros.push(`O valor do código de barras é R$ ${moeda(lido.valor)}, diferente do valor informado.`);
		} catch (e) { erros.push(e.message); }
	}
	const pdf = lerPdf(corpo.arquivo, limite);
	if (pdf.erro) erros.push(pdf.erro);
	return { linha, pdf, erros };
}

/** Prazo da tela inicial do contador -> tipo da guia. */
const TIPO_DO_PRAZO = { das: 'DAS', pis_cofins: 'PIS_COFINS', icms: 'ICMS', st: 'ICMS_ST', difal: 'DIFAL_FCP' };

module.exports = { TIPOS, SITUACOES, TIPO_DO_PRAZO, LIMITE, DIAS_AVISO, ErroGuia, texto, r2, br, mesBr, moeda, hojeSP, nomeGuia, lerCodigo, linhaDigitavel, lerPdf, lerGuia };
