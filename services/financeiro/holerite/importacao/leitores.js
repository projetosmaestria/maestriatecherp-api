const XLSX = require('xlsx');

/*
 * Leitura dos arquivos de folha da importação de holerites, sem banco (FINANCEIRO/PlanilhaVencDesc.pas do desktop):
 *
 *   dominio   Excel: um bloco por empregado ("Empregado:", CTPS e série) e os vencimentos/descontos com um mês por coluna
 *   pholha    Excel: uma linha por funcionário e evento; valores em centavos
 *   questor   texto (.FUN) separado por vírgula, uma linha por funcionário, só com os totais; valores em centavos
 *
 * Todos devolvem { pessoas, competencias, avisos }. Pessoa: { n (ordem no arquivo), linha, nome, cpf, registro, ctps, serie,
 * salario, base_irrf, eventos: [{ codigo, descricao, tipo, valor }], problemas }. As colunas são achadas a partir de um
 * rótulo fixo do arquivo, e não da posição absoluta, para valer com ou sem coluna sobrando à esquerda.
 */

const MAXIMO_LINHAS = 60000;
const MAXIMO_PESSOAS = 2000;

class ErroArquivo extends Error {}

const texto = (v) => String(v ?? '').trim();
const simples = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').toUpperCase();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const MESES = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

/** 1234.56, "1.234,56", "1.234" (milhar) → número; vazio → 0; texto que não é número → NaN. */
function numero(v) {
	if (typeof v === 'number') return v;
	let t = texto(v).replace(/[R$\s]/g, '');
	if (!t) return 0;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
	return /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/**
 * Pholha e Questor mandam os valores em centavos, sem vírgula (o desktop divide por 100). Se algum valor do arquivo tem
 * casas decimais, o arquivo está em reais e nada é dividido.
 */
function escalaDe(valores) {
	const temDecimais = valores.some((v) => /[.,]\d{1,2}$/.test(texto(v)) || (Number.isFinite(numero(v)) && !Number.isInteger(numero(v))));
	return temDecimais ? 1 : 100;
}

/** CPF com 11 dígitos (o Excel perde os zeros da frente), ou '' quando vazio ou inválido no tamanho. */
function cpf11(v) {
	const d = digitos(v);
	return d && d.length <= 11 && Number(d) > 0 ? d.padStart(11, '0') : '';
}

function linhasDaPlanilha(buffer) {
	let pasta;
	try {
		pasta = XLSX.read(buffer, { type: 'buffer', dense: false });
	} catch (e) {
		throw new ErroArquivo('Não foi possível abrir a planilha. Confira se o arquivo é XLS ou XLSX e se não está protegido por senha.');
	}
	const aba = pasta.Sheets[pasta.SheetNames[0]];
	if (!aba || !aba['!ref']) throw new ErroArquivo('A planilha está vazia.');
	const area = XLSX.utils.decode_range(aba['!ref']);
	if (area.e.r > MAXIMO_LINHAS) throw new ErroArquivo(`A planilha passa de ${MAXIMO_LINHAS.toLocaleString('pt-BR')} linhas. Divida o arquivo.`);
	return XLSX.utils.sheet_to_json(aba, { header: 1, raw: true, defval: null, blankrows: true, range: { s: { r: 0, c: 0 }, e: area.e } });
}

const ehPlanilha = (buffer) => buffer.subarray(0, 4).toString('hex') === '504b0304' || buffer.subarray(0, 4).toString('hex') === 'd0cf11e0';

function exigirPlanilha(buffer, sistema) {
	if (!ehPlanilha(buffer)) throw new ErroArquivo(`O arquivo do ${sistema} precisa ser uma planilha do Excel (XLS ou XLSX).`);
	return linhasDaPlanilha(buffer);
}

const pessoaNova = (dados) => ({ cpf: '', registro: '', ctps: '', serie: '', salario: 0, base_irrf: 0, liquido_arquivo: null, eventos: [], problemas: [], ...dados });

/** Soma no evento de mesmo código (o desktop ficava só com o último). */
function somarEvento(pessoa, evento) {
	const igual = pessoa.eventos.find((e) => e.codigo === evento.codigo && e.tipo === evento.tipo);
	if (igual) igual.valor = r2(igual.valor + evento.valor);
	else pessoa.eventos.push(evento);
}

const problema = (pessoa, t) => { if (!pessoa.problemas.includes(t)) pessoa.problemas.push(t); };

function conferirPessoas(pessoas, vazio) {
	if (!pessoas.length) throw new ErroArquivo(vazio);
	if (pessoas.length > MAXIMO_PESSOAS) throw new ErroArquivo(`O arquivo tem mais de ${MAXIMO_PESSOAS.toLocaleString('pt-BR')} funcionários. Divida o arquivo.`);
	pessoas.forEach((p, i) => { p.n = i + 1; });
	return pessoas;
}

/** Primeiro valor depois do rótulo, até 8 colunas; '' se o próximo preenchido já é outro rótulo ("Série:"). */
function depoisDoRotulo(linha, coluna) {
	for (let c = coluna + 1; c <= coluna + 8 && c < linha.length; c++) {
		const t = texto(linha[c]);
		if (t) return t.endsWith(':') ? '' : t;
	}
	return '';
}

/** Domínio. `mes` de 1 a 12 ou 13 (coluna "13 Integral"). */
function lerDominio(buffer, { mes }) {
	const linhas = exigirPlanilha(buffer, 'Domínio');
	const ehColuna = (t) => (mes === 13 ? /^13\S* INTEGRAL/.test(t) : t === MESES[mes - 1]);
	const nomeColuna = mes === 13 ? '13 Integral' : MESES[mes - 1].toLowerCase().replace('marco', 'março');
	const porChave = new Map();
	let atual = null;
	let base = 0;
	let colunaMes = -1;
	let achouColuna = false;
	linhas.forEach((linha, i) => {
		const rotulo = linha.findIndex((c) => simples(c) === 'EMPREGADO:');
		if (rotulo >= 0) {
			// No desktop: "Empregado:" na coluna 1 e "123-NOME" na 8
			base = rotulo - 1;
			colunaMes = -1;
			const identificacao = texto(linha[base + 8]) || depoisDoRotulo(linha, rotulo);
			const traco = identificacao.indexOf('-');
			const registro = traco > 0 ? identificacao.slice(0, traco).trim() : '';
			const valorDe = (nome) => { const c = linha.findIndex((x) => simples(x) === nome); return c < 0 ? '' : depoisDoRotulo(linha, c); };
			const ctps = valorDe('CTPS:');
			const serie = valorDe('SERIE:');
			const chave = [registro, ctps, serie, traco > 0 ? '' : identificacao].join('|');
			// O mesmo empregado pode continuar em outra página
			atual = porChave.get(chave) || pessoaNova({ linha: i + 1, nome: (traco > 0 ? identificacao.slice(traco + 1) : identificacao).trim(), registro, ctps, serie });
			if (!registro) problema(atual, 'O arquivo não traz o número de registro deste empregado.');
			porChave.set(chave, atual);
			return;
		}
		if (!atual) return;
		if (simples(linha[base]) === 'EMPRESA:') { atual = null; return; }
		if (simples(linha[base + 1]) === 'CODIGO') {
			colunaMes = linha.findIndex((c, k) => k >= base + 7 && ehColuna(simples(c)));
			if (colunaMes >= 0) achouColuna = true;
			return;
		}
		const codigo = texto(linha[base + 1]);
		if (colunaMes < 0 || !/^\d+$/.test(codigo) || Number(codigo) <= 0) return;
		const valor = numero(linha[colunaMes]);
		if (Number.isNaN(valor)) problema(atual, `Linha ${i + 1}: valor "${texto(linha[colunaMes])}" não é um número.`);
		else if (valor < 0) problema(atual, `Linha ${i + 1}: valor negativo no código ${codigo}.`);
		else if (valor > 0) somarEvento(atual, { codigo, descricao: texto(linha[base + 3]), tipo: null, valor: r2(valor) });
	});
	const pessoas = conferirPessoas([...porChave.values()], 'O arquivo não parece ser do Domínio: não há nenhum "Empregado:" na planilha. Confira o arquivo e o sistema escolhido.');
	if (!achouColuna) throw new ErroArquivo(`A planilha do Domínio não tem a coluna "${nomeColuna}". Confira a competência escolhida.`);
	return { pessoas, competencias: [], avisos: [] };
}

/** Pholha: colunas contadas a partir de NOME_COLABORADOR (no desktop, a coluna 11). */
function lerPholha(buffer) {
	const linhas = exigirPlanilha(buffer, 'Pholha');
	let nome = -1;
	const inicio = linhas.findIndex((l) => { nome = l.findIndex((c) => simples(c) === 'NOME_COLABORADOR'); return nome >= 0; });
	if (inicio < 0) throw new ErroArquivo('O arquivo não parece ser do Pholha: falta a coluna NOME_COLABORADOR. Confira o arquivo e o sistema escolhido.');
	const COL = { codigo: nome - 1, nome, cpf: nome + 2, mes: nome + 3, ano: nome + 4, evento: nome + 5, descricao: nome + 6, tipo: nome + 7, valor: nome + 9, salario: nome + 10, base_irrf: nome + 18 };
	const uteis = linhas.map((l, i) => ({ l, i })).slice(inicio + 1)
		.filter(({ l }) => texto(l[nome]) && simples(l[nome]) !== 'NOME_COLABORADOR' && texto(l[COL.evento]));
	const escala = escalaDe(uteis.flatMap(({ l }) => [l[COL.valor], l[COL.salario], l[COL.base_irrf]]));
	const porChave = new Map();
	const competencias = new Set();
	for (const { l, i } of uteis) {
		const cpf = cpf11(l[COL.cpf]);
		const chave = cpf || `${texto(l[COL.codigo])}|${simples(l[nome])}`;
		if (!porChave.has(chave)) porChave.set(chave, pessoaNova({ linha: i + 1, nome: texto(l[nome]), cpf, registro: texto(l[COL.codigo]) }));
		const pessoa = porChave.get(chave);
		const mes = Number(texto(l[COL.mes]));
		const ano = Number(texto(l[COL.ano]));
		if (mes >= 1 && mes <= 12 && ano >= 2000 && ano <= 2100) competencias.add(`${String(mes).padStart(2, '0')}/${ano}`);
		else throw new ErroArquivo(`Linha ${i + 1}: a competência (mês "${texto(l[COL.mes])}", ano "${texto(l[COL.ano])}") não é válida. Confira se o arquivo é do Pholha.`);
		const ler = (c) => { const v = numero(l[c]); return Number.isNaN(v) ? 0 : r2(v / escala); };
		pessoa.salario = Math.max(pessoa.salario, ler(COL.salario));
		pessoa.base_irrf = Math.max(pessoa.base_irrf, ler(COL.base_irrf));
		const valor = numero(l[COL.valor]);
		const codigo = texto(l[COL.evento]);
		const tipo = { D: 'D', V: 'V', P: 'V' }[simples(l[COL.tipo])] || null;
		if (Number.isNaN(valor)) problema(pessoa, `Linha ${i + 1}: valor "${texto(l[COL.valor])}" não é um número.`);
		else if (valor < 0) problema(pessoa, `Linha ${i + 1}: valor negativo no código ${codigo}.`);
		else if (valor > 0) somarEvento(pessoa, { codigo, descricao: texto(l[COL.descricao]), tipo, valor: r2(valor / escala) });
	}
	const pessoas = conferirPessoas([...porChave.values()], 'A planilha do Pholha não tem nenhum funcionário com vencimentos/descontos.');
	return { pessoas, competencias: [...competencias], avisos: escala === 1 ? ['Os valores do arquivo têm casas decimais e foram lidos em reais. Confira os valores na prévia.'] : [] };
}

/**
 * Questor: CPF, código, nome, salário, vencimentos, descontos, líquido, ?, "XXXXXXXMM/AAAA". O funcionário com mais de uma
 * linha tem os totais somados.
 */
function lerQuestor(buffer) {
	if (ehPlanilha(buffer)) throw new ErroArquivo('O arquivo do Questor é um arquivo de texto (.FUN), e não uma planilha do Excel. Confira o arquivo e o sistema escolhido.');
	const utf8 = buffer.toString('utf8');
	const conteudo = (utf8.includes('\uFFFD') ? buffer.toString('latin1') : utf8).replace(/^\uFEFF/, '');
	const linhas = conteudo.split(/\r?\n/).map((l, i) => ({ i, c: l.split(',').map((x) => x.trim().replace(/^"(.*)"$/, '$1').trim()) })).filter(({ c }) => c.some(Boolean));
	if (linhas.length > MAXIMO_LINHAS) throw new ErroArquivo('O arquivo tem linhas demais. Divida o arquivo.');
	if (!linhas.length) throw new ErroArquivo('O arquivo está vazio.');
	const escala = escalaDe(linhas.flatMap(({ c }) => c.slice(3, 7)));
	const porCpf = new Map();
	const competencias = new Set();
	for (const { i, c } of linhas) {
		const cpf = /^[\d.\-\s]+$/.test(c[0]) ? cpf11(c[0]) : '';
		const comp = /(0[1-9]|1[0-2])\/(20\d{2})/.exec(String(c[8] || ''));
		if (c.length < 9 || !cpf || !comp) throw new ErroArquivo(`Linha ${i + 1}: não está no formato do Questor (CPF, código, nome, salário, vencimentos, descontos, líquido e competência). Confira o arquivo e o sistema escolhido.`);
		competencias.add(comp[0]);
		if (!porCpf.has(cpf)) porCpf.set(cpf, pessoaNova({ linha: i + 1, nome: c[2], cpf, registro: c[1], liquido_arquivo: 0 }));
		const pessoa = porCpf.get(cpf);
		const [salario, vencimentos, descontos, liquido] = c.slice(3, 7).map((v) => numero(v) / escala);
		if ([salario, vencimentos, descontos, liquido].some(Number.isNaN)) { problema(pessoa, `Linha ${i + 1}: há valor que não é um número.`); continue; }
		if (vencimentos < 0 || descontos < 0) { problema(pessoa, `Linha ${i + 1}: valor negativo.`); continue; }
		pessoa.salario = Math.max(pessoa.salario, r2(salario));
		pessoa.liquido_arquivo = r2(pessoa.liquido_arquivo + liquido);
		if (vencimentos > 0) somarEvento(pessoa, { codigo: '', descricao: 'Total de vencimentos', tipo: 'V', valor: r2(vencimentos) });
		if (descontos > 0) somarEvento(pessoa, { codigo: '', descricao: 'Total de descontos', tipo: 'D', valor: r2(descontos) });
	}
	return { pessoas: conferirPessoas([...porCpf.values()], 'O arquivo não tem funcionários.'), competencias: [...competencias], avisos: escala === 1 ? ['Os valores do arquivo têm casas decimais e foram lidos em reais. Confira os valores na prévia.'] : [] };
}

const LEITORES = { dominio: lerDominio, pholha: lerPholha, questor: lerQuestor };

/** Lê o arquivo no layout do sistema. */
function ler(layout, buffer, opcoes) {
	if (!buffer.length) throw new ErroArquivo('O arquivo está vazio.');
	return LEITORES[layout](buffer, opcoes);
}

module.exports = { ErroArquivo, MESES, ler, numero, escalaDe, cpf11, simples, digitos, r2 };
