const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Dados do veículo novo por item da nota de saída (grupo "veicProd" da NF-e, tabela mvto_produtos_dados_veiculo).
 *
 * No desktop: NF.pas 5391 (menu do item, "Inserir dados do veículo do produto selecionado"), janela
 * uFrmDadosVeiculoMovimentoProduto e gravação em NF.pas 32609, sem conferir nada. O XML é montado por NFe.pas 11245, que
 * lê uma linha por nota e item; o leiaute da NF-e exige todos os campos do grupo e recusa a nota com chassi, anos ou
 * marca/modelo fora do formato. Por isso o SAX Web confere os formatos antes de gravar (24/12/2026).
 *   - sem escolha: tipo de veículo, espécie, combustível e cor DENATRAN são recusados (o desktop gravava reboque, álcool e
 *     amarela, e a espécie, que nem aparece na tela dele, sempre como passageiro);
 *   - série, motor e pintura vazios e números vazios: "0", o valor inicial do desktop (ex.: reboque não tem motor).
 * Usado na nota de saída manual e ao faturar pedido. A linha some com a nota (ON DELETE CASCADE em cad_nf).
 */

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v === undefined || v === null ? '' : v).trim();
const codigos = (de, ate) => Array.from({ length: ate - de + 1 }, (_, i) => String(de + i).padStart(2, '0'));

/** tipo: lista | texto | codigo | inteiro | decimal | ano; padrao: valor sem informar (sem ele, o campo é obrigatório). */
const CAMPOS = [
	{ chave: 'tipo_operacao', coluna: 'TIPO_OPERACAO', rotulo: 'tipo de operação', tipo: 'lista', valores: ['0', '1', '2', '3'], padrao: '0' },
	{ chave: 'chassi', coluna: 'CHASSI', rotulo: 'chassi', tipo: 'codigo', formato: /^[A-Z0-9]{17}$/, regra: 'deve ter 17 letras e números, sem espaços' },
	{ chave: 'codigo_cor_montadora', coluna: 'CODIGO_COR_MONTADORA', rotulo: 'código da cor na montadora', tipo: 'texto', maximo: 4 },
	{ chave: 'descricao_cor_montadora', coluna: 'DESCRICAO_COR_MONTADORA', rotulo: 'descrição da cor na montadora', tipo: 'texto', maximo: 40 },
	{ chave: 'potencia_cavalos', coluna: 'POTENCIA_CAVALOS', rotulo: 'potência', tipo: 'inteiro', maximo: 9999, padrao: 0 },
	{ chave: 'cilindradas', coluna: 'CILINDRADAS', rotulo: 'cilindradas', tipo: 'inteiro', maximo: 9999, padrao: 0 },
	{ chave: 'peso_liquido', coluna: 'PESO_LIQUIDO', rotulo: 'peso líquido', tipo: 'decimal', casas: 2, maximo: 99999.99, padrao: 0 },
	{ chave: 'peso_bruto', coluna: 'PESO_BRUTO', rotulo: 'peso bruto', tipo: 'decimal', casas: 2, maximo: 99999.99, padrao: 0 },
	{ chave: 'serial', coluna: 'SERIAL', rotulo: 'número de série', tipo: 'texto', maximo: 9, padrao: '0' },
	{ chave: 'tipo_combustivel', coluna: 'TIPO_COMBUSTIVEL', rotulo: 'combustível', tipo: 'lista', valores: codigos(1, 18) },
	{ chave: 'numero_motor', coluna: 'NUMERO_MOTOR', rotulo: 'número do motor', tipo: 'texto', maximo: 21, padrao: '0' },
	{ chave: 'capacidade_maxima_tracao', coluna: 'CAPACIDADE_MAXIMA_TRACAO', rotulo: 'capacidade máxima de tração', tipo: 'decimal', casas: 4, maximo: 999.9999, padrao: 0 },
	{ chave: 'distancia_eixos', coluna: 'DISTANCIA_EIXOS', rotulo: 'distância entre eixos', tipo: 'inteiro', maximo: 9999, padrao: 0 },
	{ chave: 'ano_modelo', coluna: 'ANO_MODELO', rotulo: 'ano do modelo', tipo: 'ano' },
	{ chave: 'ano_fabricacao', coluna: 'ANO_FABRICACAO', rotulo: 'ano de fabricação', tipo: 'ano' },
	{ chave: 'tipo_pintura', coluna: 'TIPO_PINTURA', rotulo: 'tipo de pintura', tipo: 'texto', maximo: 1, padrao: '0' },
	{ chave: 'tipo_veiculo', coluna: 'TIPO_VEICULO', rotulo: 'tipo de veículo', tipo: 'lista', valores: ['02', '03', '04', '05', '06', '07', '08', '10', '11', '13', '14', '17', '18', '19', '20', '21', '22', '23', '25', '26'] },
	{ chave: 'especie_veiculo', coluna: 'ESPECIE_VEICULO', rotulo: 'espécie do veículo', tipo: 'lista', valores: ['1', '2', '3', '4', '5', '6'] },
	{ chave: 'condicao_vin', coluna: 'CONDICAO_VIN', rotulo: 'condição do chassi', tipo: 'lista', valores: ['N', 'R'], padrao: 'N' },
	{ chave: 'condicao_veiculo', coluna: 'CONDICAO_VEICULO', rotulo: 'condição do veículo', tipo: 'lista', valores: ['1', '2', '3'], padrao: '1' },
	{ chave: 'codigo_marca_modelo', coluna: 'CODIGO_MARCA_MODELO', rotulo: 'código da marca/modelo', tipo: 'codigo', formato: /^\d{1,6}$/, regra: 'deve ter de 1 a 6 números (tabela do RENAVAM)' },
	{ chave: 'codigo_cor_denatran', coluna: 'CODIGO_COR_DENATRAN', rotulo: 'cor (DENATRAN)', tipo: 'lista', valores: codigos(1, 16) },
	{ chave: 'lotacao', coluna: 'LOTACAO', rotulo: 'lotação', tipo: 'inteiro', maximo: 999, padrao: 0 },
	{ chave: 'restricao', coluna: 'RESTRICAO', rotulo: 'restrição', tipo: 'lista', valores: ['0', '1', '2', '3', '4', '9'], padrao: '0' },
];

/** Lê um campo: { valor } ou { erro }. Pura. */
function lerCampo(c, bruto) {
	const t = texto(bruto);
	if (!t) return c.padrao === undefined ? { erro: `informe: ${c.rotulo}` } : { valor: c.padrao };
	if (c.tipo === 'lista') return c.valores.includes(t.toUpperCase()) ? { valor: t.toUpperCase() } : { erro: `${c.rotulo}: opção inválida (${t})` };
	if (c.tipo === 'codigo') return c.formato.test(t.toUpperCase()) ? { valor: t.toUpperCase() } : { erro: `${c.rotulo} ${c.regra}` };
	if (c.tipo === 'texto') return t.length <= c.maximo ? { valor: t } : { erro: `${c.rotulo}: até ${c.maximo} caractere${c.maximo > 1 ? 's' : ''}` };
	if (c.tipo === 'ano') return /^(19|20)\d{2}$/.test(t) ? { valor: Number(t) } : { erro: `${c.rotulo}: use 4 números (ex.: 2026)` };
	const n = Number(t.replace(',', '.'));
	const casas = c.casas || 0;
	const valor = Math.round(n * 10 ** casas) / 10 ** casas;
	if (!Number.isFinite(n) || n < 0 || valor > c.maximo || (c.tipo === 'inteiro' && !Number.isInteger(n))) {
		return { erro: `${c.rotulo}: use um número${c.tipo === 'inteiro' ? ' inteiro' : ''} de 0 a ${c.maximo.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}` };
	}
	return { valor };
}

/**
 * Lê os dados do veículo do item. Pura.
 * Devolve { linha: { <chave>: valor, todas as chaves de CAMPOS } | null (nada informado ou com erro), erros, avisos }.
 */
function lerDigitado(v, { quantidade = 0, rotulo = 'Item' } = {}) {
	const vazio = { linha: null, erros: [], avisos: [] };
	if (v === undefined || v === null) return vazio;
	if (typeof v !== 'object' || Array.isArray(v)) return { ...vazio, erros: [`${rotulo}: dados do veículo inválidos (informe um veículo por item).`] };
	if (!CAMPOS.some((c) => texto(v[c.chave]))) return vazio;
	const linha = {};
	const erros = [];
	for (const c of CAMPOS) {
		const r = lerCampo(c, v[c.chave]);
		if (r.erro) erros.push(`${rotulo}: dados do veículo, ${r.erro}.`);
		else linha[c.chave] = r.valor;
	}
	if (erros.length) return { ...vazio, erros };
	const avisos = [];
	if (Math.abs((Number(quantidade) || 0) - 1) > 1e-7) avisos.push(`${rotulo}: a NF-e leva um veículo (chassi) por item e a quantidade não é 1. Use um item para cada veículo.`);
	if (linha.ano_modelo < linha.ano_fabricacao) avisos.push(`${rotulo}: o ano do modelo é anterior ao de fabricação. Confira antes de transmitir.`);
	if (linha.peso_bruto < linha.peso_liquido) avisos.push(`${rotulo}: o peso bruto do veículo é menor que o líquido. Confira antes de transmitir.`);
	return { linha, erros, avisos };
}

/** Mesmo chassi em mais de um item da nota. itens: [{ rotulo, veiculo }]. Pura. */
function chassisRepetidos(itens) {
	const vistos = new Map();
	const erros = [];
	for (const i of (itens || []).filter((x) => x.veiculo)) {
		const { chassi } = i.veiculo;
		if (vistos.has(chassi)) erros.push(`${i.rotulo}: o chassi ${chassi} já está em outro item desta nota (${vistos.get(chassi)}).`);
		else vistos.set(chassi, String(i.rotulo).split(' (')[0]);
	}
	return erros;
}

/** Veículos digitados, em texto, para o log de alterações. itens: [{ numero, veiculo }]. Pura. */
function descrever(itens) {
	return (itens || []).filter((i) => i.veiculo)
		.map((i) => `Item ${i.numero}: chassi ${i.veiculo.chassi}, ${i.veiculo.ano_fabricacao}/${i.veiculo.ano_modelo}, marca/modelo ${i.veiculo.codigo_marca_modelo}`).join(' | ');
}

/** Grava os dados do veículo do item na mesma transação da nota. linha: a de `lerDigitado`. */
async function gravarDoItem({ nota, item, linha }, { transaction }) {
	if (!linha) return false;
	await transaction.sequelize.query(`INSERT INTO ${P()}_principal.mvto_produtos_dados_veiculo
			(NOTA_FISCAL_ID, ITEM, ${CAMPOS.map((c) => c.coluna).join(', ')})
		VALUES (:nota, :item, ${CAMPOS.map((c) => `:${c.chave}`).join(', ')})`, {
		type: QueryTypes.INSERT, replacements: { nota: Number(nota), item: Number(item), ...linha }, transaction,
	});
	return true;
}

/** Dados dos veículos gravados na nota: Map ITEM → { <chave>: valor }. */
async function daNota(nota) {
	const linhas = await require('./baixa/banco').consultar(`SELECT ITEM, ${CAMPOS.map((c) => `${c.coluna} AS ${c.chave}`).join(', ')}
		FROM ${P()}_principal.mvto_produtos_dados_veiculo WHERE NOTA_FISCAL_ID = :nota ORDER BY ITEM, ID`, { nota: Number(nota) });
	return new Map(linhas.map((l) => [Number(l.ITEM), Object.fromEntries(CAMPOS.map((c) => [c.chave,
		['inteiro', 'decimal', 'ano'].includes(c.tipo) ? Number(l[c.chave]) || 0 : texto(l[c.chave])]))]));
}

module.exports = { CAMPOS, lerDigitado, chassisRepetidos, descrever, gravarDoItem, daNota };
