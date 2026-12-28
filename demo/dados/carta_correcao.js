// Carta de correção da NF-e no demo (docs/sysnf/carta_correcao.md): a empresa 4 passa a emitir NF-e pelo SysNF simulado (porta 3049 ou
// PORTA_SYSNF) e ganha uma NF-e FICTÍCIA autorizada (nº 88201), para a carta da nota que está no SAX. As chaves das notas de fora do
// SAX não precisam de dados: o simulador responde "autorizada há 5 dias, sem cartas" para qualquer chave (POST /_simular/carta muda).
// Direto por SQL. Reexecutável. --limpar apaga a nota, as cartas da empresa 4 e devolve a empresa ao que era (sem SysNF).
//
// Uso: node demo/dados/carta_correcao.js [--limpar]
const u = require('./util');

const EMPRESA = 4;
const MARCA = 'demo:carta-correcao';
const NUMERO = 88201;
const FORA_DO_SAX = [450, 451, 452];

/** Chave fictícia da empresa 4, com o dígito verificador certo. */
function chave(cnpj, numero) {
	const d = u.dia(-5);
	const k = `41${d.slice(2, 4)}${d.slice(5, 7)}${cnpj}55001${String(numero).padStart(9, '0')}112345678`;
	const resto = [...k].reverse().reduce((t, n, i) => t + Number(n) * (2 + (i % 8)), 0) % 11;
	return `${k}${resto < 2 ? 0 : 11 - resto}`;
}

async function limpar() {
	const P = (t) => u.T('principal', t);
	const notas = (await u.sql(`SELECT CODIGO c FROM ${P('cad_nf')} WHERE DADOS5 = ?`, [MARCA])).map((x) => x.c);
	if (notas.length) {
		await u.sql(`DELETE FROM ${P('xml_fatur')} WHERE FATUR IN (?)`, [notas]);
		await u.sql(`DELETE FROM ${P('cad_nf')} WHERE CODIGO IN (?)`, [notas]);
	}
	await u.sql(`DELETE FROM ${P('carta_correcao')} WHERE EMPRESA_ID = ?`, [EMPRESA]);
	await u.sql(`UPDATE ${P('empresas')} SET SYSNF_URL = NULL, SYSNF_TIPOS = NULL, SYSNF_TOKEN_EMITENTE = NULL WHERE FILIAL = ?`, [EMPRESA]);
}

async function gerar(ctx = { contagem: {} }) {
	const P = (t) => u.T('principal', t);
	await limpar();
	await u.sql(`UPDATE ${P('empresas')} SET SYSNF_URL = ?, SYSNF_TIPOS = 'nfe', SYSNF_TOKEN_EMITENTE = 'emitente-demo-servicos' WHERE FILIAL = ?`, [`http://127.0.0.1:${process.env.PORTA_SYSNF || 3049}`, EMPRESA]);
	const [e] = await u.sql(`SELECT CNPJ c FROM ${P('empresas')} WHERE FILIAL = ?`, [EMPRESA]);
	const cnpj = e.c.replace(/\D/g, '');
	const [modelo] = await u.sql(`SELECT N.CODIGO c FROM ${P('cad_nf')} N JOIN ${P('series')} S ON S.CODIGO = N.SERIE WHERE S.MODELO = '55' AND S.ORIGEM = 'P' AND N.CLI_FOR = 'C' AND N.FILIAL = 1 ORDER BY N.CODIGO LIMIT 1`);
	if (!modelo) throw new Error('Nenhuma NF-e de saída na empresa 1 para copiar o cabeçalho.');
	const cols = (await u.sql("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_nf' AND EXTRA NOT LIKE '%auto_increment%'", [`${u.PREFIXO}_principal`])).map((x) => x.c);
	const campos = {
		FILIAL: EMPRESA, NUMERO_NF: NUMERO, DATA_EMISSAO: u.dia(-5), DT_SAIDA_ENTRADA: u.dia(-5), SITUACAO_NFE: 'A', CHAVE_NFE: chave(cnpj, NUMERO), PROTOCOLO_NFE: 141260000088201, AMBIENTE_NFE: 2,
		CANCELADA: 'N', DADOS5: MARCA, PROTOCOLO_CCE_NFE: 0, SEQ_CCE_NFE: 0, MOTIVO_CCE_NFE: null,
	};
	const novos = cols.filter((c) => campos[c] !== undefined);
	const r = await u.sql(`INSERT INTO ${P('cad_nf')} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${P('cad_nf')} WHERE CODIGO = ?`,
		[...novos.map((c) => campos[c]), modelo.c]);
	if (ctx && ctx.contagem) ctx.contagem['NF-e para a carta de correção'] = 1;
	return { nota: r.insertId, chave: campos.CHAVE_NFE, foraDoSax: FORA_DO_SAX.map((n) => chave(cnpj, n)) };
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) await limpar();
			else console.log('Carta de correção:', await gerar());
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
