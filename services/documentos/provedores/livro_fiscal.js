const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const html = require('../html_seguro');
const motor = require('../motor');
const { dataExtenso, inteiroExtenso } = require('../formatar');
const importacao = require('../importacao_desktop');
const venda = require('./venda');

/*
 * Modelos de documentos: dados do "Termo de abertura/encerramento do livro fiscal" (Contábil e Escrita > Livro fiscal >
 * Termos abertura/encerramento, permissão 067.01; SAX desktop: CONTABIL/RelTermo.pas).
 *
 * O texto do termo é um modelo de documento do tipo termo_livro_fiscal (Parâmetros > Modelos de documentos, decisão 4 de
 * 12/12/2026). Sem modelo do tipo liberado na empresa, vale o texto que a empresa tinha no SAX desktop
 * (empresas.CONFIG_TERMO, Configurações > Termo de abertura/encerramento livros fiscais, permissão 334) convertido na
 * hora; sem ele, o texto padrão abaixo.
 *
 * Variáveis do desktop (RelTermo.pas): »A0–»A9 dados da empresa, »B0/»B1 data de hoje, »B2 modelo, »B3 número,
 * »B4 folhas, »B5–»B7 entradas/saídas, »B8–»C0 abertura/encerramento. No desktop »B8–»C0 olhavam o campo
 * Entradas/Saídas e o termo saía sempre como "encerramento" (decisão 3): aqui seguem o campo Abertura/Encerramento.
 */

const TIPO = 'termo_livro_fiscal';
const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const t = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

class ErroTermo extends Error {
	constructor(mensagem, erros = []) {
		super(mensagem);
		this.tipo = 'invalido';
		this.erros = erros.length ? erros : [mensagem];
	}
}

const LIVROS = { E: 'Entradas', S: 'Saídas' };
const TIPOS_TERMO = { A: 'Abertura', E: 'Encerramento' };

// Numeral no feminino ("folhas"): quinhentas, duas, uma...
const FEMININO = { um: 'uma', dois: 'duas', duzentos: 'duzentas', trezentos: 'trezentas', quatrocentos: 'quatrocentas', quinhentos: 'quinhentas',
	seiscentos: 'seiscentas', setecentos: 'setecentas', oitocentos: 'oitocentas', novecentos: 'novecentas' };
const extensoFeminino = (v) => String(inteiroExtenso(v) || '').replace(/[a-zà-ú]+/g, (p) => FEMININO[p] || p);

/** Variáveis do termo (fora a empresa), a partir dos valores escolhidos na tela. */
function variaveisTermo({ livro, tipo, numero, modelo, folhas, data, cidade }) {
	const nomeLivro = LIVROS[livro];
	const nomeTipo = TIPOS_TERMO[tipo];
	return {
		livro: nomeLivro,
		livro_minusculo: nomeLivro.toLowerCase(),
		livro_maiusculo: nomeLivro.toUpperCase(),
		registro: `Registro de ${nomeLivro}`,
		tipo: nomeTipo,
		tipo_minusculo: nomeTipo.toLowerCase(),
		tipo_maiusculo: nomeTipo.toUpperCase(),
		abertura: tipo === 'A' ? 'S' : 'N',
		numero,
		modelo,
		folhas,
		folhas_extenso: extensoFeminino(folhas),
		data,
		local_data: [t(cidade), dataExtenso(data)].filter(Boolean).join(', '),
	};
}

/**
 * Valores da tela (lista completa de problemas): filial (liberada), livro E|S, tipo A|E, numero (1 a 999999), folhas
 * (1 a 99999), modelo (até 20), data (padrão hoje).
 */
async function lerValores(req, q = {}) {
	const problemas = [];
	const filial = inteiro(q.filial);
	if (!(filial > 0)) problemas.push('Escolha a empresa.');
	else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	const livro = t(q.livro).toUpperCase();
	if (!LIVROS[livro]) problemas.push('Escolha o livro: entradas ou saídas.');
	const tipo = t(q.tipo).toUpperCase();
	if (!TIPOS_TERMO[tipo]) problemas.push('Escolha se o termo é de abertura ou de encerramento.');
	const numero = inteiro(q.numero);
	if (!(numero >= 1 && numero <= 999999)) problemas.push('Informe o número do livro (de 1 a 999999).');
	const folhas = inteiro(q.folhas);
	if (!(folhas >= 1 && folhas <= 99999)) problemas.push('Informe a quantidade de folhas (de 1 a 99999).');
	const modelo = t(q.modelo);
	if (modelo.length > 20) problemas.push('O modelo do livro pode ter até 20 caracteres.');
	const data = t(q.data) || hoje();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(new Date(`${data}T12:00:00Z`).getTime())) problemas.push('Data do termo inválida.');
	if (problemas.length) throw new ErroTermo(problemas.join(' '), problemas);
	return { filial, livro, tipo, numero, folhas, modelo, data };
}

/** Dados para o motor: { empresa, termo } com os valores já conferidos. */
async function dados(valores) {
	const empresa = await venda.empresa(valores.filial);
	if (!empresa || !empresa.codigo) throw new ErroTermo(`A empresa ${valores.filial} não existe.`);
	return { empresa, termo: variaveisTermo({ ...valores, cidade: empresa.cidade }) };
}

/** Dados de exemplo para a prévia do editor (a empresa do modelo ou a primeira liberada). */
async function ficticio(req, filial) {
	let codigo = Number(filial) || 0;
	if (!codigo && req) {
		const permitidas = await filiais.permitidas(req);
		const [e] = await consultar(`SELECT FILIAL filial FROM ${P()}_principal.empresas WHERE FILIAL > 0
			${Array.isArray(permitidas) ? (permitidas.length ? 'AND FILIAL IN (:f)' : 'AND 1 = 0') : ''} ORDER BY FILIAL LIMIT 1`,
		{ f: Array.isArray(permitidas) && permitidas.length ? permitidas : [0] }).catch(() => []);
		codigo = e ? Number(e.filial) : 0;
	}
	const empresa = codigo ? await venda.empresa(codigo).catch(() => ({})) : {};
	const emp = empresa && empresa.codigo ? empresa : {
		codigo: 0, razao_social: 'Empresa Exemplo Ltda', nome_fantasia: 'Empresa Exemplo', cnpj: '11222333000181', inscricao_estadual: '9012345678',
		endereco: 'Avenida Brasil, 1000', bairro: 'Centro', cidade: 'Maringá', uf: 'PR', cidade_uf: 'Maringá/PR', cep: '87013000',
		telefone: '4430000000', fax: '', email: 'fiscal@exemplo.com.br', site: '', logo: '',
	};
	return { empresa: emp, termo: variaveisTermo({ livro: 'E', tipo: 'A', numero: 12, modelo: '1', folhas: 500, data: hoje(), cidade: emp.cidade }) };
}

// Marcadores do desktop (RelTermo.pas / ConfigTermo.dfm) → variáveis
const MARCADORES = {
	A0: 'empresa.razao_social', A1: 'empresa.nome_fantasia', A2: 'empresa.endereco', A3: 'empresa.bairro', A4: 'empresa.cep',
	A5: 'empresa.cidade', A6: 'empresa.uf', A7: 'empresa.telefone', A8: 'empresa.fax', A9: 'empresa.email',
	B0: 'termo.data', B1: 'termo.data_extenso', B2: 'termo.modelo', B3: 'termo.numero', B4: 'termo.folhas',
	B5: 'termo.livro_minusculo', B6: 'termo.livro', B7: 'termo.livro_maiusculo',
	B8: 'termo.tipo_minusculo', B9: 'termo.tipo', C0: 'termo.tipo_maiusculo',
};

/** Texto do termo gravado no desktop (H = HTML, M = matricial/texto) → HTML do editor com as variáveis. */
function converterDesktop(textoBruto, forma) {
	const texto = importacao.decodificar(importacao.textoDoBanco(textoBruto)).replace(/\r\n?/g, '\n');
	if (!texto.trim()) return '';
	const trocar = (s) => s.replace(/»([A-C]\d)(\[\d{3}\])?/g, (todo, codigo) => (MARCADORES[codigo] ? `{{${MARCADORES[codigo]}}}` : ''));
	if (forma === 'M') {
		// Texto puro: cada linha vira um parágrafo (espaços repetidos ficam, como na impressão matricial)
		return texto.split('\n').map((linha) => `<p>${trocar(html.escapar(linha)).replace(/ {2}/g, ' &nbsp;') || '&nbsp;'}</p>`).join('');
	}
	const corpo = texto.match(/<body[^>]*>([\s\S]*)<\/body>/i);
	return html.limpar(trocar(corpo ? corpo[1] : texto));
}

/** Modelo a partir do texto que a empresa tinha no SAX desktop, ou null. */
async function modeloDoDesktop(filial) {
	const [e] = await consultar(`SELECT CONFIG_TERMO texto, FORMA_TERMO forma FROM ${P()}_principal.empresas WHERE FILIAL = :filial`, { filial })
		.catch(() => []);
	const conteudo = e ? converterDesktop(e.texto, t(e.forma).toUpperCase() || 'H') : '';
	// Texto vazio ou só com espaços (há base com 1 caractere gravado): vale o padrão
	if (!conteudo || !conteudo.replace(/<[^>]+>|&nbsp;|\s/g, '')) return null;
	return { descricao: 'Texto do MaestriaTech desktop', conteudo, cabecalho: '', rodape: '', pagina: { ...motor.PAGINA_PADRAO, altura_cabecalho: 0, altura_rodape: 0 } };
}

const TEXTO_PADRAO = require('./livro_fiscal_texto');

const MODELO_PADRAO = {
	descricao: 'Texto padrão do MaestriaTech',
	conteudo: TEXTO_PADRAO,
	cabecalho: '',
	rodape: '',
	pagina: { ...motor.PAGINA_PADRAO, altura_cabecalho: 0, altura_rodape: 0 },
};

module.exports = { extensoFeminino, TIPO, ErroTermo, LIVROS, TIPOS_TERMO, lerValores, dados, ficticio, modeloDoDesktop, converterDesktop, variaveisTermo, TEXTO_PADRAO, MODELO_PADRAO };
