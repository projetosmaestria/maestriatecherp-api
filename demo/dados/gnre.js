// Guia GNRE no demo (docs/gnre/01_levantamento.md): cadastros da GNRE do RJ, SP e SC, o fornecedor e a conta do plano
// financeiro, os parâmetros da empresa 1 e quatro notas FICTÍCIAS da empresa 1, copiadas da nota 63006 (só o cabeçalho):
//   88101 RJ, ICMS-ST, sem guia            88102 RJ, ICMS-ST, guia rejeitada pelo portal
//   88103 SP, DIFAL, guia autorizada       88104 SP, DIFAL, sem guia
// Direto por SQL (retorno do portal simulado). Reexecutável.
//
// Uso: node demo/dados/gnre.js [--limpar]     (depois de nota_saida_produtos.js e ressarcimento_st.js)
const u = require('./util');

const MARCA = 'demo:gnre';
const EMPRESA = 1;
const FORNECEDOR = { RAZAO_SOCIAL: 'Secretaria da Fazenda Exemplo (GNRE)', NOME_FANTASIA: 'Sefaz Exemplo - GNRE', CNPJ: '11.222.333/0009-39' };
const PLANO = 'ICMS-ST e DIFAL (GNRE)';
// [tabela, UF, código, descrição, campos a mais]
const CADASTROS = [
	['receitas_gnre', 'RJ', '100099', 'ICMS Substituição Tributária por Operação'], ['receitas_gnre', 'RJ', '100102', 'ICMS Consumidor Final Não Contribuinte Outra UF por Operação'],
	['receitas_gnre', 'SP', '100099', 'ICMS Substituição Tributária por Operação'], ['receitas_gnre', 'SP', '100102', 'ICMS Consumidor Final Não Contribuinte Outra UF por Operação'],
	['receitas_gnre', 'SC', '100099', 'ICMS Substituição Tributária por Operação'],
	['documentos_gnre', 'RJ', '10', 'Nota Fiscal'], ['documentos_gnre', 'RJ', '24', 'Declaração de Importação', { campo: 'DATA_DESPACHO_ADUANEIRO' }],
	['documentos_gnre', 'SP', '10', 'Nota Fiscal'], ['documentos_gnre', 'SC', '10', 'Nota Fiscal'],
	['produtos_gnre', 'RJ', '20', 'Material de construção'], ['produtos_gnre', 'RJ', '90', 'Outros produtos'],
	['detalhamentos_gnre', 'RJ', '000001', 'Operação interestadual'],
];

async function limpar() {
	const T = u.T;
	const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE DADOS5 = ?`, [MARCA])).map((x) => x.c);
	if (!notas.length) return;
	await u.sql(`DELETE FROM ${T('principal', 'gnre')} WHERE NOTA_FISCAL_ID IN (?)`, [notas]);
	await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CHAVE_MVTO IN (?)`, [notas]);
	await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
}

/** Cadastro com o modelo de outro registro (as colunas que faltam vêm dele). */
async function clonar(banco, tabela, modelo, campos) {
	const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`, [`${u.PREFIXO}_${banco}`, tabela])).map((x) => x.c);
	const novos = cols.filter((c) => campos[c] !== undefined);
	const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${u.T(banco, tabela)} WHERE CODIGO = ?`,
		[...novos.map((c) => campos[c]), modelo]);
	return r.insertId;
}

async function auxiliar(tabela, uf, codigo, descricao, extra = {}) {
	const T = u.T;
	const [x] = await u.sql(`SELECT ID FROM ${T('principal', tabela)} WHERE UF = ? AND CODIGO = ? AND DESCRICAO = ?`, [uf, codigo, descricao]);
	if (x) return x.ID;
	const campos = { UF: uf, CODIGO: codigo, DESCRICAO: descricao };
	if (tabela === 'documentos_gnre' && extra.campo) {
		campos.CAMPOEXTRA_GNRE_ID = (await u.sql(`INSERT INTO ${T('principal', 'campoextra_gnre')} SET UF = ?, CODIGO = '9', DESCRICAO = 'Data do despacho aduaneiro', TIPO_CAMPOEXTRA = ?`, [uf, extra.campo])).insertId;
	}
	return (await u.sql(`INSERT INTO ${T('principal', tabela)} SET ?`, [campos])).insertId;
}

async function gerar(ctx = { contagem: {} }) {
	const T = u.T;
	await limpar();
	const id = {};
	for (const [tabela, uf, codigo, descricao, extra] of CADASTROS) id[`${tabela}:${uf}:${codigo}`] = await auxiliar(tabela, uf, codigo, descricao, extra);
	const [forn] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE CNPJ = ?`, [FORNECEDOR.CNPJ]);
	const fornecedor = forn ? forn.c : await clonar('publico', 'cad_forn', 1, { ...FORNECEDOR, TELEFONE: '', CELULAR: '', email: '', ATIVO: 'S' });
	const [pl] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ?`, [PLANO]);
	const [irmao] = await u.sql(`SELECT COD_CONTABIL c FROM ${T('principal', 'plano_financeiro')} WHERE CODIGO = 40`);
	const grupo = String(irmao.c).replace(/\.[^.]*$/, '');
	const [m] = await u.sql(`SELECT MAX(CAST(SUBSTRING_INDEX(COD_CONTABIL, '.', -1) AS UNSIGNED)) n FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL LIKE ?`, [`${grupo}.%`]);
	const plano = pl ? pl.c : await clonar('principal', 'plano_financeiro', 40, { NOME: PLANO, ATIVO: 'S', COD_CONTABIL: `${grupo}.${String(Number(m.n) + 1).padStart(3, '0')}`, SAXWEB_ID: null, IMPORTACAO_ID: null, RECEITA_ID: null, PROJURIS_ID: null });

	// Parâmetros da empresa: padrões do RJ (ICMS-ST) e de SP (DIFAL); SC fica sem padrão
	await u.sql(`DELETE FROM ${T('principal', 'parametro_gnre_padrao_estado')} WHERE PARAMETRO_GNRE_ID IN (SELECT ID FROM ${T('principal', 'parametro_gnre')} WHERE EMPRESA_ID = ?)`, [EMPRESA]);
	await u.sql(`DELETE FROM ${T('principal', 'parametro_gnre')} WHERE EMPRESA_ID = ?`, [EMPRESA]);
	const { insertId: parametro } = await u.sql(`INSERT INTO ${T('principal', 'parametro_gnre')} SET EMPRESA_ID = ?, ULTIMO_LOTE_TRANSMITIDO = 2, AMBIENTE = 'HOMOLOGACAO', UF_EMITENTE = 'PR', VERSAO_DOCUMENTO_FISCAL = 've200'`, [EMPRESA]);
	const st = { RECEITA_GNRE_ID: id['receitas_gnre:RJ:100099'], DOCUMENTO_GNRE_ID: id['documentos_gnre:RJ:10'], PRODUTO_GNRE_ID: id['produtos_gnre:RJ:20'] };
	const difal = { RECEITA_GNRE_ID: id['receitas_gnre:SP:100102'], DOCUMENTO_GNRE_ID: id['documentos_gnre:SP:10'], PRODUTO_GNRE_ID: null };
	await u.sql(`INSERT INTO ${T('principal', 'parametro_gnre_padrao_estado')} SET ?`, [{ PARAMETRO_GNRE_ID: parametro, UF_DESTINO: 'RJ', TIPO_IMPOSTO: 'ICMS', TRANSMITIR_INSCRICAO_ESTADUAL: 'S', ...st }]);
	await u.sql(`INSERT INTO ${T('principal', 'parametro_gnre_padrao_estado')} SET ?`, [{ PARAMETRO_GNRE_ID: parametro, UF_DESTINO: 'SP', TIPO_IMPOSTO: 'DIFAL', TRANSMITIR_INSCRICAO_ESTADUAL: 'N', ...difal }]);

	// Venda interestadual a não contribuinte: a guia é do DIFAL
	await u.sql(`UPDATE ${T('principal', 'transacoes')} SET CALCULO_GUIA_GNRE = 'DIFAL' WHERE CODIGO = 906 AND FILIAL = ?`, [EMPRESA]);
	const [modelo] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE NUMERO_NF = 63006 AND FILIAL = ? ORDER BY CODIGO LIMIT 1`, [EMPRESA]);
	const [clienteSp] = await u.sql(`SELECT CODIGO_CLI_FOR c FROM ${T('principal', 'cad_nf')} WHERE TRANSACAO = 906 AND FILIAL = ? AND ESTADO_CLI_FOR = 'SP' ORDER BY CODIGO LIMIT 1`, [EMPRESA]);
	if (!modelo || !clienteSp) throw new Error('Rode antes nota_saida_produtos.js e ressarcimento_st.js.');
	const nota = (numero, dias, campos) => clonar('principal', 'cad_nf', modelo.c, { NUMERO_NF: numero, DATA_EMISSAO: u.dia(dias), DT_SAIDA_ENTRADA: u.dia(dias), SITUACAO_NFE: 'N', CHAVE_NFE: '', CANCELADA: 'N', DADOS5: MARCA, ...campos });
	const rj = { ESTADO_CLI_FOR: 'RJ', VALOR_DIFAL: 0, VALOR_FCP: 0 };
	const sp = { TRANSACAO: 906, CODIGO_CLI_FOR: clienteSp.c, ESTADO_CLI_FOR: 'SP', VALOR_ICMS_SUB: 0, VALOR_FCP: 0 };
	await nota(88101, -1, { ...rj, VALOR_ICMS_SUB: 381.27 });
	const rejeitada = await nota(88102, -3, { ...rj, VALOR_ICMS_SUB: 214.6 });
	const autorizada = await nota(88103, -5, { ...sp, VALOR_DIFAL: 132.43 });
	await nota(88104, -1, { ...sp, VALOR_DIFAL: 92.92 });

	const [serie] = await u.sql(`SELECT SERIE s FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [rejeitada]);
	const guia = async (codigo, numero, dias, valor, campos) => {
		const d = u.dia(dias);
		const { insertId: conta } = await u.sql(`INSERT INTO ${T('financeiro', 'ct_pagar')} SET ?`, [{
			FILIAL: EMPRESA, DOCUMENTO: `NF-${String(numero).padStart(9, '0')}`, FORNECEDOR: fornecedor, VALOR: valor, VENCIMENTO: d, HISTORICO: `Pagamento referente à guia GNRE do faturamento ${numero}`,
			CENTRO_CUSTO: plano, SERIE: serie.s, DEPART: 0, VALOR_PAGO: 0, PARCIAL: 'N', DATA_LANCAMENTO: d, DESCONTO: 0, JUROS: 0, CHAVE_MVTO: codigo, PARCELA: 0, ACEITE: ' ', TIPO_PAGAMENTO: 2,
			COMPETENCIA: `${d.slice(5, 7)}/${d.slice(0, 4)}`, IMPRESSO: 'N', AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0,
		}]);
		await u.sql(`INSERT INTO ${T('principal', 'gnre')} SET ?`, [{ NOTA_FISCAL_ID: codigo, CONTA_PAGAR_ID: conta, PERIODO_REFERENCIA_APURACAO: '0', MES_REFERENCIA: Number(d.slice(5, 7)), ANO_REFERENCIA: Number(d.slice(0, 4)), XML_ENVIO: '<demo/>', ...campos }]);
	};
	await guia(rejeitada, 88102, -3, 214.6, { TIPO_IMPOSTO: 'ICMS', TRANSMITIR_INSCRICAO_ESTADUAL: 'S', ...st, PRODUTO_GNRE_ID: null, NUMERO_LOTE: 1, RECIBO_RETORNO: '2600000001', CODIGO_RETORNO: '403', DESCRICAO_RETORNO: 'Produto obrigatório para a receita informada (retorno fictício)' });
	await guia(autorizada, 88103, -5, 132.43, { TIPO_IMPOSTO: 'DIFAL', TRANSMITIR_INSCRICAO_ESTADUAL: 'N', ...difal, NUMERO_LOTE: 2, RECIBO_RETORNO: '2600000002', PROTOCOLO_RETORNO: '2600000002', CODIGO_RETORNO: '402', DESCRICAO_RETORNO: 'Lote processado com sucesso (retorno fictício)' });
	if (ctx && ctx.contagem) ctx.contagem['notas com GNRE'] = 4;
	return 4;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) await limpar();
			else console.log('GNRE:', await gerar(), 'notas');
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
