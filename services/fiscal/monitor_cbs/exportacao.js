const XLSX = require('xlsx');
const regras = require('./regras');

/*
 * Exportação da lista do monitor (decisão 11), gerada aqui na API: a tela do monitor fica no Acesso restrito, antes de
 * entrar numa empresa, sem a sessão do front que a App\Libraries\Exportacao usa. Mesmas colunas no XLSX e no CSV (só
 * dados técnicos); o CSV vai com ";" e BOM para abrir direto no Excel.
 */

const FORMATOS = {
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	csv: 'text/csv; charset=utf-8',
};

const celulaCsv = (v) => {
	const s = String(v === null || v === undefined ? '' : v);
	return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** { conteudo (Buffer), tipo, nome } da lista no formato pedido. */
function gerar(empresas, formato, { hoje = new Date().toISOString().slice(0, 10) } = {}) {
	if (!FORMATOS[formato]) throw Object.assign(new Error('Formato inválido: use xlsx ou csv.'), { status: 422 });
	const linhas = [regras.COLUNAS, ...regras.linhasExportacao(empresas)];
	const nome = `monitor_cbs_${hoje}.${formato}`;
	if (formato === 'csv') {
		const texto = linhas.map((l) => l.map(celulaCsv).join(';')).join('\r\n');
		return { conteudo: Buffer.from(`\uFEFF${texto}\r\n`, 'utf8'), tipo: FORMATOS.csv, nome };
	}
	const planilha = XLSX.utils.aoa_to_sheet(linhas);
	planilha['!cols'] = [18, 40, 14, 24, 70, 30, 12, 60, 60, 30, 14, 14, 14].map((wch) => ({ wch }));
	const livro = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(livro, planilha, 'Monitor da CBS');
	return { conteudo: XLSX.write(livro, { type: 'buffer', bookType: 'xlsx' }), tipo: FORMATOS.xlsx, nome };
}

module.exports = { gerar, FORMATOS };
