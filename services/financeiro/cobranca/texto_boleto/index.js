const catalogo = require('./catalogo');
const motor = require('./motor');
const valores = require('./valores');
const exemplo = require('./exemplo');

/*
 * Texto livre do boleto (Tipos de recebimento > Configuração de impressão de cobrança), gravado em tip_rece.CONFIGURACAO e
 * usado pelo SAX desktop e pelo SAX Web: sai na área livre do recibo do pagador.
 *
 * TIPO_IMPR: A (boleto pelo ACBr), B e F (boleto do desktop antigo, dados do recebimento ou do faturamento) e P (matricial,
 * em que o texto é o documento inteiro e só o desktop imprime).
 */

/** Modelo da janela: MATRICIAL, RECEBIMENTO ou FATURAMENTO. */
function modeloDe(tipo = {}) {
	if (tipo.tipo_impr === 'F') return 'FATURAMENTO';
	if (tipo.tipo_impr === 'B') return 'RECEBIMENTO';
	if (tipo.tipo_impr === 'A') return tipo.tipo_impressao_acbr === 'FATURAMENTO' ? 'FATURAMENTO' : 'RECEBIMENTO';
	return 'MATRICIAL';
}
/** A matricial usa as variáveis do recebimento, como no desktop. */
const origemDe = (tipo) => (modeloDe(tipo) === 'FATURAMENTO' ? 'FATURAMENTO' : 'RECEBIMENTO');
const temTexto = (tipo) => !!tipo && modeloDe(tipo) !== 'MATRICIAL' && !!motor.limpar(tipo.configuracao);

/** Linhas prontas de cada título com texto configurado: Map(código do título → { linhas, cortadas }). */
async function dosTitulos(titulos, tipos) {
	const comTexto = titulos.filter((x) => temTexto(tipos.get(Number(x.tipo_recebimento) || 0)));
	if (!comTexto.length) return new Map();
	const registros = await require('./dados').ler(comTexto.map((x) => x.codigo), tipos, origemDe);
	return new Map([...registros].map(([codigo, r]) => [codigo, montar(origemDe(r.tipo), r.tipo.configuracao, r)]));
}

const montar = (origem, texto, registros) => motor.emLinhas(motor.trocar(origem, texto, valores.montar(origem, registros)));

/** Prévia com os dados de exemplo. A matricial é o documento inteiro: não tem o limite da área do recibo. */
function previa(modelo, texto) {
	const origem = modelo === 'FATURAMENTO' ? 'FATURAMENTO' : 'RECEBIMENTO';
	const limite = modelo === 'MATRICIAL' ? { linhas: 200, colunas: 255 } : { linhas: motor.LINHAS, colunas: motor.COLUNAS };
	return { ...motor.emLinhas(motor.trocar(origem, texto, valores.montar(origem, exemplo)), limite), limite, so_desktop: motor.soNoDesktop(origem, texto) };
}

module.exports = { modeloDe, origemDe, temTexto, dosTitulos, montar, previa, variaveis: catalogo.paraTela, limpar: motor.limpar, caracteresInvalidos: motor.caracteresInvalidos };
