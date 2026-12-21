/*
 * Arquivos de carga de produtos para balanças etiquetadoras (Integrações > Balanças), linha a linha como o
 * ACBrCargaBal que o SAX desktop usa (uIntegracaoBalanca.pas → TACBrCargaBal.GerarArquivos). Layouts conferidos no
 * fonte do ACBr (Fontes/ACBrDiversos/ACBrCargaBal.pas, LGPL): PreencherFilizola, PreencherToledo (versões 0 a 3),
 * PreencherToledoMGV7, PreencherUrano, PreencherUranoS, PreencherUranoURF32 e PreencherRamuza.
 *
 * O desktop preenche só código, descrição reduzida, preço da tabela, tipo (peso/unidade, da unidade de medida) e fixa
 * ModeloEtiqueta = 1, Validade = 0 e Setor 1 "GERAL"; os demais campos do ACBr ficam no padrão (zeros e brancos),
 * então os arquivos auxiliares (receita, nutricional, tara, fornecedor...) nunca têm linhas e não são gerados.
 *
 * Modelos (balancas.MODELO_BALANCA, gravado pelo desktop como o índice do TACBrCargaBalModelo):
 *   0 Filizola   1 Toledo   2 Urano   3 Urano (S)   4 Toledo MGV5   5 Toledo MGV6   6 Toledo MGV7
 *   7 Urano URF32   8 Ramuza   9 Toledo MGV5 Ver1
 *
 * Os arquivos saem em ANSI (latin1) com quebra CRLF, como o TStringList.SaveToFile do desktop no Windows.
 */

const MODELOS = [
	{ codigo: '0', nome: 'Filizola', arquivos: 'CADTXT.TXT e SETORTXT.TXT' },
	{ codigo: '1', nome: 'Toledo', arquivos: 'TXITENS.TXT' },
	{ codigo: '2', nome: 'Urano', arquivos: 'PRODUTOS.TXT' },
	{ codigo: '3', nome: 'Urano (S)', arquivos: 'PRODUTOS.TXT' },
	{ codigo: '4', nome: 'Toledo MGV5', arquivos: 'ITENSMGV.TXT e DEPTO.TXT' },
	{ codigo: '5', nome: 'Toledo MGV6', arquivos: 'ITENSMGV.TXT e DEPTO.TXT' },
	{ codigo: '6', nome: 'Toledo MGV7', arquivos: 'ITENSMGV.TXT e DEPTO.TXT' },
	{ codigo: '7', nome: 'Urano URF32', arquivos: 'PRODUTOS.TXT' },
	{ codigo: '8', nome: 'Ramuza', arquivos: 'RAMUZA_ORIGINAL.TXT' },
	{ codigo: '9', nome: 'Toledo MGV5 Ver1', arquivos: 'ITENSMGV.TXT e DEPTO.TXT' },
];

const nomeModelo = (codigo) => (MODELOS.find((m) => m.codigo === String(codigo)) || {}).nome || `Modelo ${codigo}`;

// Valores fixos do desktop (uIntegracaoBalanca.pas, integrarProdutoArray)
const MODELO_ETIQUETA = 1;
const VALIDADE = 0;
const SETOR = { codigo: 1, descricao: 'GERAL' };

/* Auxiliares do ACBr: RFill/LFill cortam o que passa do tamanho e completam à direita/esquerda. */
const rfill = (s, n, c = ' ') => { const t = String(s ?? ''); return t.length > n ? t.slice(0, n) : t + c.repeat(n - t.length); };
const lfill = (s, n, c = '0') => { const t = String(s ?? ''); return t.length > n ? t.slice(0, n) : c.repeat(n - t.length) + t; };
/** LFill(Valor: Currency, Tamanho, Decimais): multiplica, trunca e completa com zeros (centavos já arredondados). */
const lfillValor = (v, n, decimais = 2) => lfill(String(Math.trunc(Math.round(Number(v || 0) * 10 ** decimais * 1e4) / 1e4)), n);
const soma = (s) => [...s].reduce((t, ch) => t + ch.charCodeAt(0), 0);
const hex4 = (n) => lfill(n.toString(16).toUpperCase(), 4);

/** RoundTo(preço, -2) do Delphi: arredonda para o par mais próximo no meio exato (banker's rounding). */
function arredondarCentavos(valor) {
	const x = Number(valor || 0) * 100;
	const inteiro = Math.floor(x);
	const resto = x - inteiro;
	let c;
	if (Math.abs(resto - 0.5) < 1e-7) c = inteiro % 2 === 0 ? inteiro : inteiro + 1;
	else c = Math.round(x);
	return c / 100;
}

/** FormatCurr('000000.00') no Windows em português: vírgula decimal (Urano); o Urano (S) força o ponto. */
const valorUrano = (v, separador) => {
	const [i, d] = arredondarCentavos(v).toFixed(2).split('.');
	return lfill(i, 6) + separador + d;
};

/** ValorComVirgula do URF32: FormatFloat('###,###,##0.00') em português e cada ponto trocado por vírgula, 9 posições. */
function valorUrf32(v) {
	const [i, d] = arredondarCentavos(v).toFixed(2).split('.');
	const milhar = i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
	return lfill(`${milhar},${d}`.replace(/\./g, ','), 9, ' ');
}

const tipoToledo = (t) => (t === 'unidade' ? '1' : '0');
const tipoFilizola = (t) => (t === 'unidade' ? 'U' : 'P');

/* Uma linha de produto por modelo. p = { codigo, descricao, preco, tipo: 'peso' | 'unidade' } */

function filizola(produtos) {
	const itens = produtos.map((p) => lfill(p.codigo, 6) + tipoFilizola(p.tipo) + rfill(p.descricao, 22) + lfillValor(p.preco, 7)
		+ lfill(VALIDADE, 3) + rfill(' ', 126) + lfillValor(0, 4, 3));
	const setores = produtos.map((p, i) => rfill(SETOR.descricao, 12) + lfill(p.codigo, 6) + lfill(i + 1, 4) + lfill(0, 3));
	return [['CADTXT.TXT', itens], ['SETORTXT.TXT', setores]];
}

function toledo(produtos) {
	return [['TXITENS.TXT', produtos.map((p) => lfill(SETOR.codigo, 2) + lfill(MODELO_ETIQUETA, 2) + tipoToledo(p.tipo) + lfill(p.codigo, 6)
		+ lfillValor(p.preco, 6) + lfill(VALIDADE, 3) + rfill(p.descricao, 50) + rfill('', 250))]];
}

const depto = () => [lfill(SETOR.codigo, 2) + rfill(SETOR.descricao, 40)];

function toledoMgv5Ver1(produtos) {
	const itens = produtos.map((p) => lfill(SETOR.codigo, 2) + tipoToledo(p.tipo) + lfill(p.codigo, 6) + lfillValor(p.preco, 6) + lfill(VALIDADE, 3)
		+ rfill(p.descricao, 50) + lfill(p.codigo, 6) + lfill('0', 3) + lfill(0, 4) + '1' + '1' + lfill(0, 4) + lfill('0', 12) + lfill('0', 11)
		+ lfill('0', 1) + lfill('0', 2));
	return [['ITENSMGV.TXT', itens], ['DEPTO.TXT', depto()]];
}

/** ITENSMGV.TXT do MGV5, MGV6 e MGV7: sem informação extra, extra 1/2, tara e conservação, as três versões coincidem. */
function toledoMgv(produtos) {
	const itens = produtos.map((p) => lfill(SETOR.codigo, 2) + tipoToledo(p.tipo) + lfill(p.codigo, 6) + lfillValor(p.preco, 6) + lfill(VALIDADE, 3)
		+ rfill(p.descricao, 50)
		+ lfill(0, 6) // código da informação extra
		+ lfill('0', 4) // imagem
		+ lfill(0, 6) // informação nutricional
		+ '1' + '1' // imprime validade e embalagem
		+ lfill(0, 4) // fornecedor
		+ lfill('0', 12) // lote
		+ lfill('0', 11) // código especial
		+ lfill('0', 1) // versão do preço
		+ lfill('0', 4) // som
		+ lfill('0', 4) // tara
		+ lfill(0, 4) // fracionador
		+ lfill(0, 4) + lfill(0, 4) // campos extras 1 e 2
		+ lfill(0, 4) // conservação
		+ lfill('', 12)); // EAN-13 do fornecedor
	return [['ITENSMGV.TXT', itens], ['DEPTO.TXT', depto()]];
}

function urano(produtos) {
	return [['PRODUTOS.TXT', produtos.map((p) => {
		const linha = '\x0A\x02' + lfill(p.codigo, 5) + tipoFilizola(p.tipo) + rfill(p.descricao, 20) + valorUrano(p.preco, ',') + lfill(VALIDADE, 4) + 'D';
		return linha + hex4(soma(linha)) + '\x03';
	})]];
}

function uranoS(produtos) {
	return [['PRODUTOS.TXT', produtos.map((p) => {
		const inform = lfill(p.codigo, 6) + tipoFilizola(p.tipo) + rfill(p.descricao, 30) + valorUrano(p.preco, '.') + lfill(VALIDADE, 4)
			+ 'D0000' + ' '.repeat(28);
		return '\x10\x02' + inform + hex4(soma(inform)).toLowerCase() + '\x03';
	})]];
}

function uranoUrf32(produtos) {
	return [['PRODUTOS.TXT', produtos.map((p) => lfill(p.codigo, 6, ' ') + '*' + (p.tipo === 'unidade' ? '6' : '0') + rfill(p.descricao, 20)
		+ valorUrf32(p.preco) + lfill(VALIDADE, 5, ' ') + 'D')]];
}

function ramuza(produtos) {
	const nutri = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => lfill(String(n), 2) + lfill(0, 5) + lfill(0, 3)).join('')
		+ [9, 10, 11, 12].map(() => lfill('0', 2) + lfill('0', 5) + lfill('0', 3)).join('');
	return [['RAMUZA_ORIGINAL.TXT', produtos.map((p, i) => lfill(String(i + 1), 4) + 'A' + '0' + lfill(p.codigo, 6) + lfillValor(p.preco, 6)
		+ (p.tipo === 'unidade' ? '1' : '0') + lfill(VALIDADE, 3) + lfill('0', 13) + lfillValor(0, 5) + lfill(MODELO_ETIQUETA, 2)
		+ nutri + '##' + rfill(p.descricao, 24) + '##' + '##')]];
}

const GERADORES = { 0: filizola, 1: toledo, 2: urano, 3: uranoS, 4: toledoMgv, 5: toledoMgv, 6: toledoMgv, 7: uranoUrf32, 8: ramuza, 9: toledoMgv5Ver1 };

/** Texto em latin1 (o que não existe em latin1 vira "?"). */
function paraLatin1(texto) {
	return Buffer.from([...texto].map((ch) => (ch.charCodeAt(0) <= 0xff ? ch : '?')).join(''), 'latin1');
}

/**
 * Arquivos do modelo para os produtos: [{ nome, conteudo: Buffer }]. Cada linha termina em CRLF (como o desktop).
 * Lança erro com o código `modelo_invalido` se o modelo não existir.
 */
function gerar(modelo, produtos) {
	const gerador = GERADORES[String(modelo)];
	if (!gerador) { const e = new Error(`Modelo de balança ${modelo} não reconhecido.`); e.codigo = 'modelo_invalido'; throw e; }
	const lista = produtos.map((p) => ({ ...p, preco: arredondarCentavos(p.preco) }));
	return gerador(lista).filter(([, linhas]) => linhas.length).map(([nome, linhas]) => ({ nome, conteudo: paraLatin1(linhas.map((l) => `${l}\r\n`).join('')) }));
}

module.exports = { MODELOS, nomeModelo, gerar, arredondarCentavos, _int: { rfill, lfill, lfillValor, valorUrano, valorUrf32, soma } };
