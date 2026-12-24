const bancoEmpresa = require('../../../utils/banco_empresa');
const { consultar } = require('../informados');
const { documento } = require('../../sped_fiscal/bloco0');
const regras = require('./regras');

/*
 * Estoque de abertura da CBS no arquivo: registro F150 (docs/sped_contribuicoes/05_estoque_abertura.md, parte 3).
 *
 * Só no mês escolhido ao fechar o estoque, debaixo do F010 da matriz, também no regime cumulativo. Não entra na apuração nem no
 * saldo dos créditos (decisão 10). Enquanto o leiaute do banco não tiver o F150, o arquivo desse mês fica bloqueado (decisão 14):
 * para liberar, basta aplicar o leiaute de 2027.
 */

const PRI = bancoEmpresa.banco('principal');
const [PRIMEIRO_MES, ULTIMO_MES] = ['2027-01-01', '2027-06-01'];
const NATUREZA = '18';
const CST = '50';
const DIFERENCA_ACEITA = 0.01; // 1% entre a base que sai do PIS pago e a que sai da COFINS paga
const { n, r2, DESCRICOES } = regras;
const reais = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/** Estoque deste CNPJ previsto para o mês ('AAAA-MM-01'): { id, fechado, fechado_em, linhas } ou null. */
async function ler(raiz, mes) {
	if (mes < PRIMEIRO_MES || mes > ULTIMO_MES) return null;
	const [c] = await consultar(`SELECT ID, SITUACAO, DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d %H:%i:%s') FECHADO_EM FROM ${PRI}.sped_contrib_estoque WHERE RAIZ_CNPJ = :raiz AND COMPETENCIA_ARQUIVO = :mes`, { raiz, mes });
	if (!c) return null;
	const fechado = c.SITUACAO === 'FECHADO';
	const linhas = fechado ? await consultar(`SELECT PRODUTO produto, DESCRICAO_ESTOQUE descricao_estoque, VALOR_ESTOQUE valor_estoque, VALOR_BASE valor_base, ALIQUOTA_PIS aliquota_pis, ALIQUOTA_COFINS aliquota_cofins,
		VALOR_PIS valor_pis, VALOR_COFINS valor_cofins FROM ${PRI}.sped_contrib_estoque_item WHERE ID_ESTOQUE = :id AND DESCRICAO_ESTOQUE IS NOT NULL ORDER BY ID`, { id: c.ID }) : [];
	return { id: n(c.ID), fechado, fechado_em: c.FECHADO_EM, linhas };
}

/** Registros F150 (sem o F010): um por descrição e, nos importados, por par de alíquotas. */
function registros(linhas, bloqueios = [], avisos = []) {
	return Object.keys(DESCRICOES).flatMap((descricao) => regras.partesDoArquivo(descricao, linhas.filter((l) => l.descricao_estoque === descricao)).map((p) => {
		const chave = `${DESCRICOES[descricao].nome}, ${String(p.aliquota_pis).replace('.', ',')}% e ${String(p.aliquota_cofins).replace('.', ',')}%`;
		if (p.base > p.valor_estoque) bloqueios.push({ reg: 'F150', chave: `${chave}: base ${reais(p.base)}, estoque ${reais(p.valor_estoque)}`, mensagem: 'O PIS e a COFINS pagos na importação dão uma base maior que o valor do estoque. Confira os valores pagos e as alíquotas desses itens.' });
		if (p.base_pis && Math.abs(p.base_pis - p.base_cofins) > DIFERENCA_ACEITA * Math.max(p.base_pis, p.base_cofins)) avisos.push({ reg: 'F150', chave, mensagem: 'O PIS e a COFINS pagos na importação não combinam com as alíquotas. Confira os itens importados do estoque de abertura.' });
		return {
			REG: 'F150', NAT_BC_CRED: NATUREZA, VL_TOT_EST: p.valor_estoque, EST_IMP: r2(p.valor_estoque - p.base), VL_BC_EST: p.base, VL_BC_MEN_EST: p.base_mensal, CST_PIS: CST, ALIQ_PIS: p.aliquota_pis, VL_CRED_PIS: p.pis_mensal,
			CST_COFINS: CST, ALIQ_COFINS: p.aliquota_cofins, VL_CRED_COFINS: p.cofins_mensal, DESC_EST: DESCRICOES[descricao].codigo, COD_CTA: '',
		};
	}));
}

/**
 * Junta o F150 ao bloco F já montado. Devolve { F, estoque }: estoque = { id, fechado_em, credito } só quando ele entrou no arquivo.
 */
function incluir(F, estoque, { leiaute, matriz, estabelecimentos, bloqueios, avisos }) {
	if (!estoque) return { F, estoque: null };
	if (!estoque.fechado) {
		avisos.push({ reg: 'F150', chave: '', mensagem: 'O estoque de abertura da CBS está previsto para este mês, mas ainda não foi fechado: ele não entrou no arquivo.' });
		return { F, estoque: null };
	}
	const linhas = registros(estoque.linhas, bloqueios, avisos);
	if (!leiaute.registros.has('F150')) {
		bloqueios.push({ reg: 'F150', chave: '', mensagem: 'O arquivo com o estoque de abertura da CBS ainda não pode ser gerado: falta a versão de 2027 do programa validador da Receita. Para gerar este mês sem o estoque, reabra o estoque de abertura e feche com outro mês.' });
		return { F, estoque: null };
	}
	if (!linhas.length) return { F, estoque: null };
	const cnpj = documento(matriz.CNPJ, 14);
	const saida = [...F];
	let inicio = saida.findIndex((r) => r.REG === 'F010' && r.CNPJ === cnpj);
	if (inicio < 0) { saida.unshift({ REG: 'F010', CNPJ: cnpj }); inicio = 0; }
	// Dentro do estabelecimento o F150 vem depois do F130 e antes do F600
	let fim = inicio + 1;
	while (fim < saida.length && saida[fim].REG !== 'F010' && saida[fim].REG < 'F150') fim++;
	saida.splice(fim, 0, ...linhas);
	const dono = estabelecimentos.find((e) => n(e.empresa.FILIAL) === n(matriz.FILIAL));
	if (dono) dono.comDocumentos = true;
	const credito = r2(linhas.reduce((t, l) => t + l.VL_CRED_PIS + l.VL_CRED_COFINS, 0) * regras.PARCELAS);
	return { F: saida, estoque: { id: estoque.id, fechado_em: estoque.fechado_em, credito } };
}

module.exports = { ler, registros, incluir };
