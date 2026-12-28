const comum = require('../contador_pendencia/regras');

/*
 * Documentos trocados com o contador (docs/contador/01_decisoes.md, etapa 6, entrega 3): regras puras, sem banco. O banco guarda
 * só a data da validade; Vigente, A vencer e Vencido são calculados. Folha de pagamento é a categoria restrita (1077.06).
 */

const CATEGORIAS = {
	CONTRATO_SOCIAL: 'Contrato social e alterações', CERTIDAO: 'Certidão', ALVARA_LICENCA: 'Alvará ou licença', PROCURACAO: 'Procuração', CONTRATO: 'Contrato',
	EXTRATO_BANCARIO: 'Extrato bancário', BALANCO_RELATORIO: 'Balanço ou relatório contábil', FOLHA_PAGAMENTO: 'Folha de pagamento', OUTRO: 'Outro documento',
};
const RESTRITA = 'FOLHA_PAGAMENTO';
const VALIDADES = { SEM_VALIDADE: 'Sem validade', VIGENTE: 'Vigente', A_VENCER: 'A vencer', VENCIDO: 'Vencido' };
const DIAS_AVISO = 30;

class ErroDocumento extends Error {
	constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
}

const { texto, br, hojeSP, dataValida, ladoDe } = comum;
const mesBr = (d) => (d ? `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : '');
const restrita = (categoria) => categoria === RESTRITA;
const temCategoria = (c) => Object.prototype.hasOwnProperty.call(CATEGORIAS, c);
const dias = (validade, hoje) => (validade ? Math.round((Date.parse(`${validade}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000) : null);
const situacaoValidade = (faltam) => (faltam === null ? 'SEM_VALIDADE' : faltam < 0 ? 'VENCIDO' : faltam <= DIAS_AVISO ? 'A_VENCER' : 'VIGENTE');

/**
 * Documento conferido a partir do corpo: { linha, arquivos, erros }. `atual` = na alteração, o que já está gravado: os arquivos
 * são opcionais (enviados, substituem os anteriores) e a validade que já passou é aceita se não mudou.
 */
function lerDocumento(corpo = {}, { limite = comum.LIMITE, hoje = hojeSP(), atual = null } = {}) {
	const erros = [];
	const mes = texto(corpo.mes).slice(0, 7);
	const linha = {
		CATEGORIA: texto(corpo.categoria).toUpperCase(), TITULO: texto(corpo.titulo).replace(/\s+/g, ' '), COMPETENCIA: mes ? `${mes}-01` : null,
		VALIDADE: texto(corpo.validade) || null, OBSERVACAO: texto(corpo.observacao) || null,
	};
	if (!temCategoria(linha.CATEGORIA)) erros.push('Escolha a categoria.');
	if (!linha.TITULO) erros.push('Informe o título.');
	else if (linha.TITULO.length > 120) erros.push('O título tem até 120 caracteres.');
	if (mes && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) erros.push('O mês não é válido.');
	else if (!mes && restrita(linha.CATEGORIA)) erros.push('Informe o mês da folha.');
	if (linha.VALIDADE && !dataValida(linha.VALIDADE)) erros.push('A validade não é uma data válida.');
	else if (linha.VALIDADE && linha.VALIDADE < hoje && !(atual && atual.validade === linha.VALIDADE)) erros.push('A validade não pode ser uma data que já passou.');
	if (linha.OBSERVACAO && linha.OBSERVACAO.length > 500) erros.push('A observação tem até 500 caracteres.');
	const lidos = comum.lerArquivos(corpo.arquivos, limite);
	erros.push(...lidos.erros);
	if (!atual && !lidos.arquivos.length && !lidos.erros.length) erros.push('Escolha o arquivo.');
	return { linha, arquivos: lidos.arquivos, erros };
}

module.exports = { ...comum, CATEGORIAS, RESTRITA, VALIDADES, DIAS_AVISO, ErroDocumento, texto, br, mesBr, hojeSP, ladoDe, restrita, dias, situacaoValidade, lerDocumento };
