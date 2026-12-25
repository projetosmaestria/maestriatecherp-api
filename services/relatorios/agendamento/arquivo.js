const XLSX = require('xlsx');
const { ErroRelatorio } = require('../definicao');
const pdf = require('./pdf');

/*
 * Arquivo do relatório em anexo (XLSX, CSV ou PDF), a partir do resultado do motor (motor.js). Mesmo conteúdo da
 * exportação da tela, que é montada no SAX Web (app/Controllers/General/Custom_reports.php): ao mudar um, mude o outro.
 */

const LIMITE_PDF = 5000;
const NUMERICOS = ['numero', 'quantidade', 'moeda', 'percentual'];
const TIPOS = {
	XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', CSV: 'text/csv; charset=utf-8', PDF: 'application/pdf',
};

const dataBr = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const decimais = (v, min, max) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max });

/** Valor como na tela. */
function formatar(v, tipo, total = false) {
	if (v === null || v === undefined || v === '') return '';
	switch (tipo) {
		case 'moeda': return decimais(v, 2, 2);
		case 'percentual': return `${decimais(v, 2, 2)}%`;
		case 'quantidade': return decimais(v, 0, 3);
		case 'numero': return total ? decimais(v, 0, 2) : String(v);
		case 'data': return dataBr(v);
		case 'sn': return v === 'S' ? 'Sim' : 'Não';
		default: return String(v);
	}
}

/** Valor para a planilha: número como número, o resto como texto. */
function celula(v, tipo) {
	if (v === null || v === undefined || v === '') return '';
	return NUMERICOS.includes(tipo) ? Number(Number(v).toFixed(tipo === 'quantidade' ? 4 : 2)) : formatar(v, tipo);
}

/** Linhas com os grupos repetidos nas primeiras colunas; o grupo que já é coluna não se repete (exceto data por mês, ano...). */
function planilhaLinhas(r) {
	const nomes = new Map(r.subtotais.map((s) => [JSON.stringify(s.chaves), s.textos]));
	const colunas = r.colunas.map((c) => c.campo);
	const grupos = r.grupos.map((g, i) => ({ ...g, i })).filter((g) => !colunas.includes(g.campo) || g.intervalo);
	return [
		[...grupos.map((g) => g.rotulo), ...r.colunas.map((c) => c.rotulo)],
		...r.linhas.map((l) => {
			const textos = nomes.get(JSON.stringify(l.grupos)) || [];
			return [...grupos.map((g) => String(textos[g.i] ?? '')), ...l.valores.map((v, i) => celula(v, r.colunas[i].tipo))];
		}),
	];
}

/** Uma linha por grupo, com uma coluna para cada nível, e o total geral no fim. */
function planilhaTotais(r) {
	const niveis = r.grupos.length;
	const valores = (totais) => totais.map((v, i) => celula(v, r.totais[i].tipo));
	const completar = (lista) => [...lista, ...Array(Math.max(niveis, 1) - lista.length).fill('')];
	return [
		[...(niveis ? r.grupos.map((g) => g.rotulo) : ['Total']), ...r.totais.map((t) => t.rotulo)],
		...r.subtotais.map((s) => [...completar(s.nivel < niveis ? [...s.textos, 'Total'] : s.textos), ...valores(s.totais)]),
		[...completar(['Total geral']), ...valores(r.geral.totais)],
	];
}

function aba(linhas) {
	const folha = XLSX.utils.aoa_to_sheet(linhas);
	const amostra = linhas.slice(0, 500);
	folha['!cols'] = linhas[0].map((_, c) => ({ wch: Math.min(Math.max(...amostra.map((l) => String(l[c] ?? '').length), 8) + 2, 60) }));
	folha['!autofilter'] = { ref: folha['!ref'] };
	return folha;
}

// O Excel executa como fórmula o texto que começa com = + - @: no CSV ele vai com apóstrofo
const semFormula = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
function celulaCsv(v) {
	const s = typeof v === 'number' ? String(v).replace('.', ',') : String(semFormula(v) ?? '');
	return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const nomeArquivo = (titulo, quando, formato) => `${String(titulo).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'relatorio'}-${quando.slice(0, 16).replace(/[-:]/g, '').replace(' ', '-')}.${formato.toLowerCase()}`;

const quantidadeLinhas = (r) => (r.detalhe ? r.linhas.length : r.subtotais.length);

/** "Vencimento de 01/12/2026 a 31/12/2026", ou a posição atual nos assuntos sem período. */
const descreverPeriodo = (r) => (r.periodo ? `${r.periodo.data} de ${dataBr(r.periodo.inicio)} a ${dataBr(r.periodo.fim)}` : 'Posição atual');

/** Anexo { filename, content, contentType }. dados: { titulo, empresa, descricao, quando }. */
async function gerar(r, formato, dados) {
	const anexo = (content) => ({ filename: nomeArquivo(dados.titulo, dados.quando, formato), content, contentType: TIPOS[formato] });
	if (formato === 'PDF') {
		const n = quantidadeLinhas(r);
		if (n > LIMITE_PDF) throw new ErroRelatorio(`O PDF comporta até ${LIMITE_PDF.toLocaleString('pt-BR')} linhas e o relatório tem ${n.toLocaleString('pt-BR')}. Mude o formato para planilha Excel ou CSV, ou reduza o período.`);
		return anexo(await pdf.gerar(r, dados, { formatar, numerico: (t) => NUMERICOS.includes(t) }));
	}
	const linhas = r.detalhe ? planilhaLinhas(r) : planilhaTotais(r);
	if (formato === 'CSV') return anexo(Buffer.from(`\uFEFF${linhas.map((l) => l.map(celulaCsv).join(';')).join('\r\n')}\r\n`, 'utf8'));
	const livro = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(livro, aba(linhas), r.detalhe ? 'Linhas' : 'Totais');
	if (r.detalhe && r.totais.length) XLSX.utils.book_append_sheet(livro, aba(planilhaTotais(r)), 'Totais');
	return anexo(XLSX.write(livro, { type: 'buffer', bookType: 'xlsx', compression: true }));
}

module.exports = { gerar, formatar, planilhaLinhas, planilhaTotais, nomeArquivo, quantidadeLinhas, descreverPeriodo, TIPOS, LIMITE_PDF };
