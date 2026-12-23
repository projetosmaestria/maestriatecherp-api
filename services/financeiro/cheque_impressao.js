const b = require('./baixa/banco');
const extenso = require('../../utils/extenso');

/*
 * Impressão do cheque emitido e a configuração dela na conta movimento (SAX desktop: _Shared/ConfigCheque.pas e
 * ChequesEmitidos.pas, ppImprimirchequeClick). O texto fica em ct_mvto.CONFIGURACAO, uma linha do texto por linha do
 * papel, com marcas no lugar dos dados: »A3[040] = o favorecido em 40 posições. A web grava e lê o mesmo texto, então a
 * configuração vale nos dois. O desktop manda o texto à impressora matricial; a web devolve as linhas prontas e o
 * front monta o PDF com letra de largura fixa: 10 letras por polegada (17 na condensada) e 6 ou 8 linhas por polegada.
 *
 * Regras das marcas (TCAD.EncSubst): o dado é cortado ou completado até o tamanho pedido e cobre as posições seguintes do
 * texto; [000] = o dado inteiro. Tamanho de 100 ou mais troca só a marca, sem cobrir o que vem depois (como no desktop).
 * Diferenças: o extenso que não cabe nas duas linhas e o campo coberto por outro geram aviso (o desktop cortava calado).
 */

const CAMPOS = [
	{ marca: '»A0', nome: 'Valor', tamanho: 15 }, { marca: '»A1', nome: 'Valor por extenso, 1ª linha', tamanho: 60 }, { marca: '»A2', nome: 'Valor por extenso, 2ª linha', tamanho: 60 },
	{ marca: '»A3', nome: 'Favorecido', tamanho: 50 }, { marca: '»A4', nome: 'Cidade', tamanho: 20 }, { marca: '»A5', nome: 'Dia', tamanho: 2 }, { marca: '»A6', nome: 'Mês por extenso', tamanho: 10 },
	{ marca: '»A7', nome: 'Ano, 1 dígito', tamanho: 1 }, { marca: '»A8', nome: 'Ano, 2 dígitos', tamanho: 2 }, { marca: '»A9', nome: 'Ano, 4 dígitos', tamanho: 4 }, { marca: '»B0', nome: 'Vencimento do pré-datado', tamanho: 10 },
];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const LIMITE_TEXTO = 8000;
const EXEMPLO = { valor: 1234.56, favorecido: 'FORNECEDOR DE EXEMPLO LTDA', cidade: 'CIDADE', emissao: '2026-03-05', vencimento: '2026-04-15' };

// O desktop guarda " como ¤ e \ como ¥ (o texto ia direto no SQL)
const doBanco = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/¤/g, '"').replace(/¥/g, '\\');
const paraBanco = (v) => Buffer.from(String(v).replace(/"/g, '¤').replace(/\\/g, '¥'), 'latin1');
const linhasDe = (texto) => String(texto ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');

/** Tamanho escrito na marca que começa em `pos` (0 = o dado inteiro). */
const tamanhoEm = (linha, pos) => Number(linha.substr(pos + 4, 3).replace(/\D/g, '')) || 0;

/** Troca todas as marcas da linha pelo dado (TCAD.EncSubst). */
function trocar(linha, marca, dado, completar = ' ') {
	let r = linha;
	for (let voltas = 0; voltas < 50; voltas += 1) {
		const pos = r.indexOf(marca);
		if (pos < 0) return r;
		const tamanho = tamanhoEm(r, pos);
		const valor = tamanho ? dado.padEnd(tamanho, completar).slice(0, tamanho) : dado;
		const inteira = `${marca}[${String(tamanho).padStart(2, '0')}]`;
		if (r.startsWith(inteira, pos)) r = r.slice(0, pos) + valor + r.slice(pos + inteira.length);
		else {
			const resto = r.slice(pos + Math.max(tamanho, 8));
			r = r.slice(0, pos) + valor + (resto.startsWith(']') ? resto.slice(1) : resto);
		}
	}
	return r;
}

/** Extenso nas duas linhas, sem cortar palavra e completado com *; `sobra`: o que não coube. */
function dividirExtenso(texto, tam1, tam2) {
	let um = texto;
	if (tam1 && texto.length > tam1) {
		const corte = texto.lastIndexOf(' ', tam1);
		um = texto.slice(0, corte > 0 ? corte : tam1);
	}
	if (!tam1) um = '';
	const resto = texto.slice(um.length).trim();
	return { um: um.padEnd(tam1, '*'), dois: resto.slice(0, tam2).padEnd(tam2, '*'), sobra: resto.slice(tam2).trim() };
}

/** Linhas do cheque. `dados`: { valor, favorecido, cidade, emissao, vencimento } (datas AAAA-MM-DD). Devolve { linhas, avisos }. */
function montar(texto, dados) {
	const linhas = linhasDe(texto);
	const tamanhoDe = (marca) => { const l = linhas.find((x) => x.includes(marca)); return l === undefined ? null : tamanhoEm(l, l.indexOf(marca)); };
	const porExtenso = extenso(dados.valor).toUpperCase();
	const [t1, t2] = [tamanhoDe('»A1'), tamanhoDe('»A2')];
	// [000] no extenso: a linha leva o texto inteiro
	const e = dividirExtenso(porExtenso, t1 === 0 ? porExtenso.length : t1 || 0, t2 === 0 ? porExtenso.length : t2 || 0);
	const [ano, mes, dia] = String(dados.emissao || '').split('-');
	const valores = [
		['»A0', b.moeda(dados.valor), '#'], ['»A1', e.um, '#'], ['»A2', t2 === 0 ? e.dois.replace(/\*+$/, '') : e.dois, '#'], ['»A3', String(dados.favorecido || '')], ['»A4', String(dados.cidade || '')],
		['»A5', dia || ''], ['»A6', MESES[Number(mes) - 1] || ''], ['»A7', (ano || '').slice(3)], ['»A8', (ano || '').slice(2)], ['»A9', ano || ''],
		['»B0', dados.vencimento && dados.vencimento !== dados.emissao ? b.dataBr(dados.vencimento) : ''],
	];
	const avisos = [];
	if (t1 === null && t2 === null) avisos.push('A configuração não tem o valor por extenso.');
	else if (e.sobra) avisos.push(`O valor por extenso não cabe no espaço configurado: faltou "${e.sobra}".`);
	const tamFavorecido = tamanhoDe('»A3');
	if (tamFavorecido && String(dados.favorecido || '').length > tamFavorecido) avisos.push('O nome do favorecido foi cortado para caber no espaço configurado.');
	// Um campo cobre as posições seguintes: marca que ficou embaixo de outra não sai no papel
	const cobertos = new Set();
	const prontas = linhas.map((l) => valores.reduce((r, [marca, valor, c]) => {
		if (l.includes(marca) && !r.includes(marca)) cobertos.add(marca);
		return trocar(r, marca, valor, c);
	}, l));
	for (const marca of cobertos) avisos.push(`O campo "${CAMPOS.find((x) => x.marca === marca).nome}" ficou coberto pelo campo que vem antes dele na linha: deixe mais espaço entre os dois.`);
	return { linhas: prontas, avisos };
}

/** Confere o texto antes de gravar: lista de problemas. */
function conferir(texto) {
	const t = String(texto ?? '');
	if (!t.trim()) return [];
	const erros = [];
	if (t.length > LIMITE_TEXTO) erros.push(`O texto pode ter até ${LIMITE_TEXTO.toLocaleString('pt-BR')} caracteres.`);
	const fora = [...new Set(Array.from(t.normalize('NFC')).filter((c) => c.codePointAt(0) > 0xFF))];
	if (fora.length) erros.push(`Caracteres que o MaestriaTech desktop não lê: ${fora.slice(0, 10).join(' ')}`);
	const conhecidas = CAMPOS.map((c) => c.marca);
	const marcas = t.match(/»../g) || [];
	const estranhas = [...new Set(marcas.filter((m) => !conhecidas.includes(m)))];
	if (estranhas.length) erros.push(`Campos desconhecidos: ${estranhas.join(', ')}`);
	if (/»[AB]\d(?!\[\d{2,3}\])/.test(t)) erros.push('Todo campo precisa do tamanho entre colchetes, por exemplo »A3[040].');
	if (!marcas.includes('»A0')) erros.push('Inclua o campo do valor (»A0).');
	if (!marcas.includes('»A3')) erros.push('Inclua o campo do favorecido (»A3).');
	return erros;
}

const opcoes = (c) => ({ espacamento: c.sexto_oitavo === 'S' ? '6' : '8', condensado: c.condensado === 'S', negrito: c.negrito === 'S' });

/** Configuração da conta: { configuracao, espacamento '6'|'8', condensado, negrito }. */
async function ler(conta) {
	const [c] = await b.consultar(`SELECT CONFIGURACAO AS texto, SEXTO_OITAVO AS sexto_oitavo, CONDENSADO AS condensado, NEGRITO AS negrito FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :conta`, { conta: Number(conta) || 0 });
	return c ? { configuracao: doBanco(c.texto), ...opcoes(c) } : null;
}

/** Grava a configuração (a impressora do desktop não muda). */
async function gravar(conta, { configuracao, espacamento, condensado, negrito }) {
	const texto = String(configuracao ?? '').normalize('NFC');
	await b.executar(`UPDATE ${b.FIN()}.ct_mvto SET CONFIGURACAO = :texto, SEXTO_OITAVO = :espaco, CONDENSADO = :condensado, NEGRITO = :negrito WHERE CODIGO = :conta`, {
		conta: Number(conta), texto: texto.trim() ? paraBanco(linhasDe(texto).join('\r\n')) : '', espaco: espacamento === '6' ? 'S' : 'O', condensado: condensado ? 'S' : 'N', negrito: negrito ? 'S' : 'N',
	});
	return ler(conta);
}

/** Cidade da empresa da conta. */
async function cidadeDaConta(conta) {
	const [e] = await b.consultar(`SELECT TRIM(e.CIDADE) AS cidade FROM ${b.FIN()}.ct_mvto c JOIN ${b.PRI()}.empresas e ON e.FILIAL = c.FILIAL WHERE c.CODIGO = :conta`, { conta: Number(conta) || 0 });
	return (e && e.cidade) || '';
}

module.exports = { CAMPOS, EXEMPLO, LIMITE_TEXTO, montar, trocar, dividirExtenso, conferir, ler, gravar, cidadeDaConta, doBanco, paraBanco };
