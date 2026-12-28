const XLSX = require('xlsx');

/*
 * Tabela IBPT: leitura do arquivo (sem banco). Dois formatos:
 *   CSV_IBPT   o arquivo por UF do "De Olho no Imposto" (TabelaIBPTax<UF><versão>.csv), separado por ";", com cabeçalho:
 *              codigo;ex;tipo;descricao;nacionalfederal;importadosfederal;estadual;municipal;vigenciainicio;vigenciafim;chave;versao;fonte
 *   PLANILHA   XLS/XLSX com as mesmas colunas ou só as 8 primeiras, na ordem que o SAX desktop lê
 *              (_Shared/uImportacaoPlanilhaIBPT.pas). A planilha pode não ter UF, versão nem vigência.
 * Tipo: 0 = NCM, 1 = NBS, 2 = lista de serviços (LC 116). O código é gravado como número, sem os zeros à esquerda.
 * Linha com problema recusa o arquivo inteiro: devolve todos os problemas, com o número da linha.
 */

class ErroArquivo extends Error {
	constructor(mensagem, erros = []) { super(mensagem); this.erros = erros; }
}

const MAXIMO_BYTES = 15 * 1024 * 1024;
const MAXIMO_LINHAS = 60000;
const MAXIMO_ERROS = 50;
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const DIGITOS = { 0: 8, 1: 9, 2: 4 };
const ORDEM = ['codigo', 'ex', 'tabela', 'descricao', 'nacional', 'importado', 'estadual', 'municipal'];
const NOMES = {
	codigo: ['codigo', 'ncm'], ex: ['ex', 'excecao'], tabela: ['tipo', 'tabela'], descricao: ['descricao'],
	nacional: ['nacionalfederal', 'aliqnac', 'nacional'], importado: ['importadosfederal', 'aliqimp', 'importado', 'importados'],
	estadual: ['estadual', 'aliquotaestadual'], municipal: ['municipal', 'aliquotamunicipal'],
	inicio: ['vigenciainicio'], fim: ['vigenciafim'], chave: ['chave'], versao: ['versao'], fonte: ['fonte'],
};
const ROTULOS = { nacional: 'federal (nacional)', importado: 'federal (importado)', estadual: 'estadual', municipal: 'municipal' };

const texto = (v) => String(v ?? '').trim();
const simples = (v) => texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const p2 = (n) => String(n).padStart(2, '0');

/** Linha de CSV com ";". Aspas só valem no começo do campo: a descrição pode ter polegadas (1/2"). */
function separar(linha) {
	const campos = [];
	let i = 0;
	while (i <= linha.length) {
		if (linha[i] === '"') {
			let valor = '';
			let j = i + 1;
			while (j < linha.length && !(linha[j] === '"' && (j + 1 === linha.length || linha[j + 1] === ';'))) {
				if (linha[j] === '"' && linha[j + 1] === '"') j += 1;
				valor += linha[j];
				j += 1;
			}
			campos.push(valor);
			i = j + 2;
			if (j + 1 >= linha.length) break;
		} else {
			const fim = linha.indexOf(';', i);
			campos.push(linha.slice(i, fim < 0 ? linha.length : fim));
			if (fim < 0) break;
			i = fim + 1;
		}
	}
	return campos;
}

function decodificar(buffer) {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
	} catch (erro) {
		return new TextDecoder('windows-1252').decode(buffer);
	}
}

const ehPlanilha = (b) => (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf);

/** Linhas do arquivo: [{ numero, campos }], sem as vazias. */
function linhasDo(buffer) {
	if (!ehPlanilha(buffer)) {
		return decodificar(buffer).split(/\r\n|\n|\r/).map((l, i) => ({ numero: i + 1, campos: separar(l) }));
	}
	let livro;
	try {
		livro = XLSX.read(buffer, { type: 'buffer', cellHTML: false, cellFormula: false });
	} catch (erro) {
		throw new ErroArquivo('Não foi possível abrir a planilha. Salve de novo em XLSX ou use o CSV do IBPT.');
	}
	const aba = livro.Sheets[livro.SheetNames[0]];
	return XLSX.utils.sheet_to_json(aba, { header: 1, raw: true, defval: '', blankrows: true }).map((campos, i) => ({ numero: i + 1, campos }));
}

/** Posição de cada coluna pelo cabeçalho; sem cabeçalho conhecido, vale a ordem do desktop. */
function posicoes(cabecalho) {
	const nomes = cabecalho.map(simples);
	const achadas = {};
	Object.entries(NOMES).forEach(([campo, opcoes]) => {
		const i = nomes.findIndex((n) => opcoes.includes(n));
		if (i >= 0) achadas[campo] = i;
	});
	if (ORDEM.every((c) => achadas[c] !== undefined)) return achadas;
	return cabecalho.length >= ORDEM.length ? Object.fromEntries(ORDEM.map((c, i) => [c, i])) : null;
}

function percentual(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	let t = texto(v).replace('%', '');
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** dd/mm/aaaa, aaaa-mm-dd ou data do Excel → aaaa-mm-dd; inválida → null. */
function dataISO(v) {
	let a; let m; let d;
	if (typeof v === 'number') {
		const s = XLSX.SSF.parse_date_code(v);
		if (!s) return null;
		[a, m, d] = [s.y, s.m, s.d];
	} else {
		const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(texto(v));
		const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto(v));
		if (br) [a, m, d] = [+br[3], +br[2], +br[1]];
		else if (iso) [a, m, d] = [+iso[1], +iso[2], +iso[3]];
		else return null;
	}
	const dt = new Date(Date.UTC(a, m - 1, d));
	return a >= 2000 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${a}-${p2(m)}-${p2(d)}` : null;
}

function lerItem(campos, pos, problema) {
	const v = (campo) => campos[pos[campo]];
	const tipo = texto(v('tabela'));
	if (!['0', '1', '2'].includes(tipo)) return problema(`tipo "${tipo}" inválido (0 = NCM, 1 = NBS, 2 = serviço)`);
	const codigo = texto(v('codigo')).replace(/[.\s-]/g, '');
	if (!/^\d+$/.test(codigo) || codigo.replace(/^0+/, '').length > DIGITOS[tipo]) return problema(`código "${texto(v('codigo'))}" inválido`);
	const ex = texto(v('ex')) || '0';
	if (!/^\d{1,3}$/.test(ex)) return problema(`EX "${ex}" inválido`);
	const item = { tabela: Number(tipo), codigo: Number(codigo), ex: Number(ex), descricao: texto(v('descricao')).slice(0, 500) };
	for (const campo of Object.keys(ROTULOS)) {
		// Estadual e municipal em branco = não se aplica; os federais são obrigatórios
		const vazio = texto(v(campo)) === '' && ['estadual', 'municipal'].includes(campo);
		const n = vazio ? 0 : percentual(v(campo));
		if (n === null || n < 0 || n > 100) return problema(`percentual ${ROTULOS[campo]} "${texto(v(campo))}" inválido`);
		item[campo] = Math.round(n * 100) / 100;
	}
	return item;
}

const chaveDo = (i) => `${i.tabela}|${i.codigo}|${i.ex}`;
const mesmosPercentuais = (a, b) => Object.keys(ROTULOS).every((c) => Math.abs(Number(a[c]) - Number(b[c])) < 0.005);

/** UF no nome do arquivo do IBPT: TabelaIBPTaxSC26.2.A.csv → SC. */
function ufDoNome(nome) {
	const uf = (/ibptax[\s_-]*([a-z]{2})(?![a-z])/i.exec(texto(nome)) || [])[1];
	return uf && UFS.includes(uf.toUpperCase()) ? uf.toUpperCase() : '';
}

/**
 * Lê o arquivo: { formato, nome, uf, versao, chave, fonte, vigencia_inicio, vigencia_fim, repetidos, itens }.
 * Lança ErroArquivo com a lista de problemas.
 */
function ler({ nome, conteudo }) {
	const buffer = Buffer.from(texto(conteudo), 'base64');
	if (!buffer.length) throw new ErroArquivo('O arquivo está vazio.');
	if (buffer.length > MAXIMO_BYTES) throw new ErroArquivo('O arquivo passa de 15 MB. A tabela do IBPT de uma UF tem cerca de 2 MB.');
	const linhas = linhasDo(buffer).filter((l) => l.campos.some((c) => texto(c) !== ''));
	if (linhas.length > MAXIMO_LINHAS) throw new ErroArquivo('O arquivo tem linhas demais para uma tabela do IBPT. Escolha o arquivo de uma só UF.');
	const pos = linhas.length ? posicoes(linhas[0].campos) : null;
	if (!pos) throw new ErroArquivo('Este arquivo não é uma tabela do IBPT. Use o CSV da sua UF ou uma planilha com as colunas código, EX, tipo, descrição, nacional, importado, estadual e municipal, nesta ordem.');
	// Sem cabeçalho, a primeira linha já é um item
	const dados = /^[\d.\s-]+$/.test(texto(linhas[0].campos[pos.codigo])) ? linhas : linhas.slice(1);

	const erros = [];
	let total = 0;
	const itens = new Map();
	const cabecalho = { inicio: new Set(), fim: new Set(), versao: new Set(), chave: new Set(), fonte: new Set() };
	let repetidos = 0;
	for (const { numero, campos } of dados) {
		const problema = (descricao) => {
			total += 1;
			if (erros.length < MAXIMO_ERROS) erros.push(`Linha ${numero}: ${descricao}.`);
			return null;
		};
		const item = lerItem(campos, pos, problema);
		if (!item) continue;
		const anterior = itens.get(chaveDo(item));
		if (anterior && !mesmosPercentuais(anterior, item)) { problema(`código ${item.codigo} (EX ${item.ex}) repetido com percentuais diferentes`); continue; }
		if (anterior) { repetidos += 1; continue; }
		itens.set(chaveDo(item), item);
		Object.entries(cabecalho).forEach(([campo, valores]) => {
			const bruto = pos[campo] === undefined ? '' : campos[pos[campo]];
			if (texto(bruto) === '') return;
			const valor = ['inicio', 'fim'].includes(campo) ? dataISO(bruto) : texto(bruto);
			if (valor === null) problema(`vigência "${texto(bruto)}" inválida`);
			else valores.add(valor);
		});
	}
	if (total) throw new ErroArquivo(`O arquivo tem ${total} ${total === 1 ? 'linha com problema' : 'linhas com problema'}. Nada foi gravado.`, erros);
	if (!itens.size) throw new ErroArquivo('O arquivo não tem nenhum item.');
	if (cabecalho.versao.size > 1 || cabecalho.fim.size > 1) throw new ErroArquivo('O arquivo mistura versões ou vigências diferentes. Baixe de novo o arquivo de uma só UF.');
	const unico = (campo, tamanho) => ([...cabecalho[campo]][0] || '').slice(0, tamanho);
	const [inicio, fim] = [unico('inicio', 10), unico('fim', 10)];
	if (inicio && fim && inicio > fim) throw new ErroArquivo('A vigência do arquivo termina antes de começar.');
	return {
		formato: ehPlanilha(buffer) ? 'PLANILHA' : 'CSV_IBPT', nome: texto(nome).slice(0, 150), uf: ufDoNome(nome), versao: unico('versao', 20),
		chave: unico('chave', 20), fonte: unico('fonte', 60), vigencia_inicio: inicio || null, vigencia_fim: fim || null, repetidos, itens: [...itens.values()],
	};
}

module.exports = { ErroArquivo, UFS, ler, dataISO, chaveDo, mesmosPercentuais };
