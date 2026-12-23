/*
 * SPED Fiscal: TIPO_ITEM do 0200. Vale o "Tipo no SPED" do produto (cad_prod.TIPO_ITEM_SPED) e, sem ele, o tipo do produto
 * (cad_prod.TIPO, mapa do desktop, GerarSpedFiscal.pas l.1159). O bloco K só aceita os tipos 00 a 06 e 10.
 */

const TIPO_ITEM = { 0: '07', 1: '01', 2: '07', 3: '01', 4: '01', 5: '07', 6: '08', 7: '04', 8: '00', 9: '99', 10: '09', 11: '10' };
const TIPOS_SPED = {
	MERCADORIA_PARA_REVENDA: { codigo: '00', nome: 'Mercadoria para revenda' },
	MATERIA_PRIMA: { codigo: '01', nome: 'Matéria-prima' },
	EMBALAGEM: { codigo: '02', nome: 'Embalagem' },
	PRODUTO_EM_PROCESSO: { codigo: '03', nome: 'Produto em processo' },
	PRODUTO_ACABADO: { codigo: '04', nome: 'Produto acabado' },
	SUBPRODUTO: { codigo: '05', nome: 'Subproduto' },
	PRODUTO_INTERMEDIARIO: { codigo: '06', nome: 'Produto intermediário' },
	USO_E_CONSUMO: { codigo: '07', nome: 'Material de uso e consumo' },
	ATIVO_IMOBILIZADO: { codigo: '08', nome: 'Ativo imobilizado' },
	OUTROS_INSUMOS: { codigo: '10', nome: 'Outros insumos' },
	OUTRAS: { codigo: '99', nome: 'Outras' },
};
const NOMES = { ...Object.fromEntries(Object.values(TIPOS_SPED).map((t) => [t.codigo, t.nome])), '09': 'Serviços' };
const DO_BLOCO_K = ['00', '01', '02', '03', '04', '05', '06', '10'];
const MAQUINA = 11; // cad_prod.TIPO "Máquina/Ferramenta": sai como 10 no 0200, mas não é insumo

const informado = (p) => TIPOS_SPED[String(p.TIPO_ITEM_SPED || '').trim()] || null;

/** p = { TIPO, TIPO_ITEM_SPED } */
function tipoItem(p) {
	const i = informado(p);
	return i ? i.codigo : TIPO_ITEM[Number(p.TIPO) || 0] || '99';
}

/** O produto entra no bloco K? Máquina/Ferramenta só com o "Tipo no SPED" informado. */
const doBlocoK = (p) => (Number(p.TIPO) !== MAQUINA || !!informado(p)) && DO_BLOCO_K.includes(tipoItem(p));

module.exports = { TIPO_ITEM, TIPOS_SPED, NOMES, DO_BLOCO_K, MAQUINA, tipoItem, doBlocoK };
