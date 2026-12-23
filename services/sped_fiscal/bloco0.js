const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { cortar, alfanumerico, algarismos, limparTexto } = require('./formatar');
const { TIPO_ITEM, tipoItem } = require('./tipo_item');

/*
 * SPED Fiscal: bloco 0 (abertura, identificação e referências), a partir dos cadastros e das referências coletadas dos
 * demais blocos (services/sped_fiscal/referencias.js). Só leitura: não grava spdf0150, reg205 nem nada no banco
 * (decisão 3).
 *
 * Origem dos dados (como o desktop, GerarSpedFiscal.pas Bloco_0 l.730 e USped.pas), com as correções do levantamento:
 *   0000  empresas (razão social, CNPJ, UF, IE, COD_CIDADE_IBGE, CMC, SUFRAMA); versão pela data inicial do período;
 *         perfil da opção ou do parâmetro SPED_PERFIL_EMPRESA; IND_ATIV 0 (industrial) com a apuração do IPI
 *   0002  só com IND_ATIV 0 (classificação da opção, padrão 00)
 *   0005  empresas (fantasia, endereço, telefone, e-mail)
 *   0100  empresas.*_CON (contador), que a opção `contador` pode substituir
 *   0150  cad_clie (C + código) e cad_forn (F + código) citados nos documentos; CNPJ alfanumérico mantido (só números
 *         recebem zeros à esquerda); IE "ISENTO"/0 vazia; exterior sem documento, IE e município
 *   0190  unidades do 0200, do 0220 e as usadas nos documentos (descrição de cad_unid)
 *   0200  cad_prod + class_fiscal + unid_prod (produtos P + código) e cad_serv + tipos_serv (serviços S + código);
 *         UNID_INV = unidade base do produto (fator 1, a mesma regra da rotina de estoque); TIPO_ITEM pelo cad_prod.TIPO_ITEM_SPED ou, sem ele, pelo cad_prod.TIPO
 *         (mapa do desktop); COD_BARRA = GTIN válido da unidade base (o desktop mandava o número do fabricante);
 *         ALIQ_ICMS vazio (o desktop mandava 0 e 17 fixo no RS; defeito 16); CEST do produto ou, se o NCM tiver um só
 *         CEST, o da tabela cad_cest
 *   0205  sped_efd.reg205 (descrição anterior) do item, sem gravar ID_SPED: alterações com fim no período ou ainda não
 *         informadas (ID_SPED 0) e fim antes do fim do período, sem sobreposição
 *   0220  unidades usadas nos documentos diferentes da UNID_INV, com o fator do cadastro (unid_prod.FATOR_QTDE) e o
 *         GTIN válido da unidade (o desktop mandava o texto literal "GTIN-13"; defeito 16)
 *   0300/0305  bens do CIAP citados no G125 (ref.bem, blocoG.js): conta do 0500, centro de custo do 0600 e o nome dele na
 *         função do bem; 0600 só com os centros desses bens (etapa 4a)
 *   0400  transações citadas (NATUREZA)
 *   0450/0460  textos citados pelos blocos C e D (coletor)
 *   0500  contas do plano contábil citadas no H010 (parte 2c): COD_CTA = código contábil (COD_CONTABIL, o do plano que
 *         o contador usa), NIVEL = nível do código (01 = 1), IND_CTA = analítica/sintética, COD_NAT_CC pelo tipo da
 *         conta (A 01, P 02, L 03, R 04, C 05, demais 09) e DT_ALT = última alteração (ou cadastro). O desktop montava o
 *         0500 do plano financeiro, com o nível igual ao código da conta superior e o código reduzido (defeito 15).
 * Fora desta parte: 0015, 0175 (alterações do participante: sem histórico confiável no banco), 0206, 0210, 0221,
 * COD_PRNC do 0300 (bem principal do componente).
 *
 * Devolve também `unidInv` (COD_ITEM -> UNID_INV do 0200, para o H010) e `contas` (código reduzido -> COD_CTA do 0500).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const LOTE = 500;
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

// plano_contabil.TIPO_CONTA -> COD_NAT_CC do 0500 (01 ativo, 02 passivo, 03 patrimônio líquido, 04 resultado, 05 compensação, 09 outras)
const COD_NAT_CC = { A: '01', P: '02', L: '03', R: '04', C: '05' };

/* ------------------------------------------------------------------ documentos */

/** CNPJ/CPF para o arquivo: letras e números; só números recebem zeros à esquerda até o tamanho (CNPJ alfanumérico). */
function documento(valor, tamanho) {
	const t = alfanumerico(valor);
	if (!t || /^0+$/.test(t)) return '';
	return /^\d+$/.test(t) && t.length < tamanho ? t.padStart(tamanho, '0') : t;
}

function cpfValido(cpf) {
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
	const dv = (base) => {
		const soma = base.split('').reduce((s, d, i) => s + Number(d) * (base.length + 1 - i), 0);
		const r = (soma * 10) % 11;
		return r === 10 ? 0 : r;
	};
	return dv(cpf.slice(0, 9)) === Number(cpf[9]) && dv(cpf.slice(0, 10)) === Number(cpf[10]);
}

/** CNPJ numérico ou alfanumérico (letra vale o código ASCII − 48; IN RFB 2.229/2024). */
function cnpjValido(cnpj) {
	if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
	const valor = (c) => c.charCodeAt(0) - 48;
	const dv = (base) => {
		const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const soma = base.split('').reduce((s, c, i) => s + valor(c) * pesos[i], 0);
		const r = soma % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return dv(cnpj.slice(0, 12)) === Number(cnpj[12]) && dv(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

/** GTIN-8/12/13/14 com dígito verificador certo; senão vazio. */
function gtin(valor) {
	const t = algarismos(valor);
	if (![8, 12, 13, 14].includes(t.length) || /^0+$/.test(t)) return '';
	const digitos = t.split('').map(Number);
	const dv = digitos.pop();
	const soma = digitos.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
	return (10 - (soma % 10)) % 10 === dv ? t : '';
}

/** Inscrição estadual: letras e números; ISENTO e zeros viram vazio. */
function inscricao(valor) {
	const t = alfanumerico(valor);
	if (!t || t === 'ISENTO' || t === 'ISENTA' || /^0+$/.test(t)) return '';
	return t.slice(0, 14);
}

/** Telefone com DDD (até 11 algarismos; tira o 55 do país). */
function telefone(valor) {
	let t = algarismos(valor);
	if (t.length > 11 && t.startsWith('55')) t = t.slice(2);
	if (t.length > 11 && t.startsWith('0')) t = t.replace(/^0+/, '');
	return t.length >= 8 && t.length <= 11 ? t : '';
}

const cep = (valor) => { const t = algarismos(valor); return t.length === 8 && !/^0+$/.test(t) ? t : ''; };
const municipio = (valor) => { const t = algarismos(valor); return t.length === 7 && t !== '0000000' ? t : ''; };
const suframa = (valor) => { const t = algarismos(valor); return t && !/^0+$/.test(t) ? t.padStart(9, '0').slice(-9) : ''; };
const unidade = (valor) => cortar(String(valor ?? '').toUpperCase(), 6);
const codLista = (valor) => {
	const t = algarismos(valor);
	if (!t || /^0+$/.test(t)) return '';
	return t.length <= 2 ? `${t.padStart(2, '0')}.00` : `${t.slice(0, -2).padStart(2, '0')}.${t.slice(-2)}`;
};

/* ------------------------------------------------------------------ leituras */

async function lerEmpresa(filial) {
	const [e] = await consultar(`SELECT FILIAL, RAZAO_SOCIAL, NOME_FANTASIA, CNPJ, INSCRICAO, ESTADO, COD_CIDADE_IBGE, CMC, SUFRAMA, ENDERECO, NUMERO,
		COMPLEMENTO, BAIRRO, CEP, TELEFONE, FAX, EMAIL, SPED_PERFIL_EMPRESA, NOME_CON, CPF_CON, CRC_CON, CNPJ_CON, CEP_CON, END_CON, NUM_CON,
		COM_CON, BAI_CON, TEL_CON, FAX_CON, EMA_CON, COD_CIDCON_IBGE FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial });
	return e || null;
}

async function lerParticipantes(codigos) {
	const porTipo = { C: [], F: [] };
	for (const c of codigos) porTipo[c[0]].push(Number(c.slice(1)));
	const lidos = new Map();
	for (const lote of lotes(porTipo.C)) {
		const linhas = await consultar(`SELECT CODIGO, NOME, FIS_JUR, CPF DOC, RG IE, SUFRAMA, PAIS, ESTADO, COD_CIDADE_IBGE, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO
			FROM ${PUB}.cad_clie WHERE CODIGO IN (:lote)`, { lote });
		for (const l of linhas) lidos.set(`C${l.CODIGO}`, l);
	}
	for (const lote of lotes(porTipo.F)) {
		const linhas = await consultar(`SELECT CODIGO, RAZAO_SOCIAL NOME, FIS_JUR, CNPJ DOC, INSCRICAO IE, SUFRAMA, PAIS, ESTADO, COD_CIDADE_IBGE, ENDERECO, NUMERO,
			COMPLEMENTO, BAIRRO FROM ${PUB}.cad_forn WHERE CODIGO IN (:lote)`, { lote });
		for (const l of linhas) lidos.set(`F${l.CODIGO}`, l);
	}
	return lidos;
}

async function lerProdutos(codigos) {
	const produtos = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT P.CODIGO, P.DESCRICAO, P.TIPO, P.TIPO_ITEM_SPED, P.CEST, CF.NCM, CF.EX
			FROM ${PUB}.cad_prod P LEFT JOIN ${PUB}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL WHERE P.CODIGO IN (:lote)`, { lote });
		for (const l of linhas) produtos.set(Number(l.CODIGO), { ...l, unidades: [] });
		const unidades = await consultar(`SELECT U.PRODUTO, U.ITEM, TRIM(U.SIGLA) SIGLA, U.FATOR_QTDE, U.FATOR_VAL, U.PADR_ENT, U.CODIGO_BARRAS, CU.DESCRICAO
			FROM ${PUB}.unid_prod U LEFT JOIN ${PUB}.cad_unid CU ON CU.CODIGO = U.CODUNID WHERE U.PRODUTO IN (:lote) ORDER BY U.PRODUTO, U.ITEM`, { lote });
		for (const u of unidades) { const p = produtos.get(Number(u.PRODUTO)); if (p) p.unidades.push(u); }
	}
	return produtos;
}

/** CEST único por NCM (cad_cest); NCM com mais de um CEST não é preenchido (o desktop pegava o primeiro). */
async function lerCestPorNcm(ncms) {
	const unicos = new Map();
	for (const lote of lotes(ncms)) {
		const linhas = await consultar(`SELECT NCM, MIN(CEST) CEST, COUNT(DISTINCT CEST) QTD FROM ${PUB}.cad_cest WHERE NCM IN (:lote) GROUP BY NCM`, { lote });
		for (const l of linhas) if (n(l.QTD) === 1) unicos.set(texto(l.NCM), algarismos(l.CEST));
	}
	return unicos;
}

/** CEST de cada produto (Map código → CEST ou ''): o do cadastro ou, sem ele, o único do NCM. produtos = Map de lerProdutos. */
async function lerCest(produtos) {
	const valido = (v) => { const t = algarismos(v); return /^\d{7}$/.test(t) && !/^0+$/.test(t) ? t : ''; };
	const ncmDe = (p) => { const t = algarismos(p.NCM); return t.length === 8 && !/^0+$/.test(t) ? t : ''; };
	const semCest = [...produtos.values()].filter((p) => !valido(p.CEST)).map(ncmDe).filter(Boolean);
	const porNcm = await lerCestPorNcm([...new Set(semCest)]);
	return new Map([...produtos].map(([codigo, p]) => [codigo, valido(p.CEST) || valido(porNcm.get(ncmDe(p)))]));
}

async function lerServicos(codigos) {
	const servicos = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT SE.CODIGO, SE.APLICACAO, IFNULL(NULLIF(TRIM(SE.CODIGO_LISTA_SERVICO), ''), TS.COD_LISTA) COD_LISTA FROM ${PUB}.cad_serv SE
			LEFT JOIN ${PUB}.tipos_serv TS ON TS.CODIGO = SE.TIPO_SERV WHERE SE.CODIGO IN (:lote)`, { lote });
		for (const l of linhas) servicos.set(Number(l.CODIGO), l);
	}
	return servicos;
}

/** reg205 fica no banco sped_efd (do desktop); sem o banco, não há 0205. */
async function lerAlteracoes(produtos, dtIni, dtFin) {
	const porProduto = new Map();
	if (!produtos.length) return porProduto;
	try {
		for (const lote of lotes(produtos)) {
			const linhas = await consultar(`SELECT ID, COD_ANT_ITEM PRODUTO, DESCR_ANT_ITEM, DT_INI, DT_FIM, ID_SPED FROM ${SPED}.reg205
				WHERE COD_ANT_ITEM IN (:lote) AND DT_FIM < :dtFin AND (DT_FIM >= :dtIni OR IFNULL(ID_SPED, 0) = 0) ORDER BY COD_ANT_ITEM, DT_INI, ID`,
			{ lote, dtIni, dtFin });
			for (const l of linhas) {
				const k = Number(l.PRODUTO);
				if (!porProduto.has(k)) porProduto.set(k, []);
				porProduto.get(k).push(l);
			}
		}
	} catch (e) {
		if (!/doesn't exist|ER_BAD_DB_ERROR|Unknown database|ER_NO_SUCH_TABLE/i.test(e.message)) throw e;
	}
	return porProduto;
}

async function lerNaturezas(filial, codigos) {
	const lidas = new Map();
	for (const lote of lotes(codigos)) {
		const linhas = await consultar(`SELECT CODIGO, NATUREZA FROM ${PRI}.transacoes WHERE FILIAL = :filial AND CODIGO IN (:lote)`, { filial, lote });
		for (const l of linhas) lidas.set(Number(l.CODIGO), l);
	}
	return lidas;
}

/* ------------------------------------------------------------------ montagem */

const ordemCodigo = (a, b) => (a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a.localeCompare(b));

/** Unidade base do produto: fator 1 (quantidade e valor), depois a padrão de entrada, depois a primeira. */
function unidadeBase(unidades) {
	const lista = [...unidades].sort((a, b) => {
		const base = (u) => (Math.abs(n(u.FATOR_QTDE) - 1) < 1e-9 && Math.abs(n(u.FATOR_VAL) - 1) < 1e-9 ? 0 : 1);
		return base(a) - base(b) || (a.PADR_ENT === 'S' ? 0 : 1) - (b.PADR_ENT === 'S' ? 0 : 1) || n(a.ITEM) - n(b.ITEM);
	});
	return lista[0] || null;
}

function montar0150(cod, p, avisos) {
	const exterior = texto(p.ESTADO).toUpperCase() === 'EX';
	const pais = algarismos(p.PAIS);
	const r = {
		REG: '0150', COD_PART: cod, NOME: cortar(p.NOME, 100), COD_PAIS: pais && !/^0+$/.test(pais) ? pais : (exterior ? '' : '1058'),
		CNPJ: '', CPF: '', IE: '', COD_MUN: '', SUFRAMA: '',
		END: cortar(p.ENDERECO, 60), NUM: cortar(p.NUMERO, 10), COMPL: cortar(p.COMPLEMENTO, 60), BAIRRO: cortar(p.BAIRRO, 60),
	};
	if (exterior) {
		if (!r.COD_PAIS || r.COD_PAIS === '1058' || r.COD_PAIS === '01058') avisos.push({ reg: '0150', chave: cod, mensagem: 'participante do exterior sem o código do país' });
		return r;
	}
	if (texto(p.FIS_JUR).toUpperCase() === 'F') {
		r.CPF = documento(p.DOC, 11);
		if (r.CPF && !cpfValido(r.CPF)) avisos.push({ reg: '0150', chave: cod, mensagem: `CPF inválido (${r.CPF})` });
	} else {
		r.CNPJ = documento(p.DOC, 14);
		if (r.CNPJ && !cnpjValido(r.CNPJ)) avisos.push({ reg: '0150', chave: cod, mensagem: `CNPJ inválido (${r.CNPJ})` });
	}
	if (!r.CPF && !r.CNPJ) avisos.push({ reg: '0150', chave: cod, mensagem: 'participante sem CPF/CNPJ' });
	r.IE = inscricao(p.IE);
	r.COD_MUN = municipio(p.COD_CIDADE_IBGE);
	if (!r.COD_MUN) avisos.push({ reg: '0150', chave: cod, mensagem: 'participante sem a cidade do IBGE' });
	r.SUFRAMA = suframa(p.SUFRAMA);
	if (!r.END) avisos.push({ reg: '0150', chave: cod, mensagem: 'participante sem endereço' });
	return r;
}

/**
 * 0500 das contas citadas (códigos reduzidos do plano contábil), com o código que vai no arquivo. Usado também pelo SPED
 * PIS/COFINS. Devolve { linhas, contas: Map código reduzido -> COD_CTA }.
 */
async function montar0500(codigos, dtIni, dtFin, avisos) {
	const contas = new Map();
	const codContas = [...codigos].sort((a, b) => a - b);
	const lidasContas = new Map();
	for (const lote of lotes(codContas)) {
		const linhas = await consultar(`SELECT CODIGO, NOME, ANA_SIN, NIVEL, COD_CONTABIL, TIPO_CONTA, DATA_CADASTRO, DATA_ALTERACAO
			FROM ${PRI}.plano_contabil WHERE CODIGO IN (:lote)`, { lote });
		for (const l of linhas) lidasContas.set(Number(l.CODIGO), l);
	}
	const linhas0500 = [];
	for (const cod of codContas) {
		const c = lidasContas.get(cod);
		if (!c) { avisos.push({ reg: '0500', chave: String(cod), mensagem: `conta ${cod} não existe no plano contábil` }); continue; }
		const codCta = cortar(texto(c.COD_CONTABIL) || String(cod), 60);
		contas.set(cod, codCta);
		const dtAlt = [c.DATA_ALTERACAO, c.DATA_CADASTRO].map(isoData).find((d) => /^[12]\d{3}-(0[1-9]|1[0-2])-\d{2}$/.test(d)); // o desktop grava 0000-00-00
		linhas0500.push({
			REG: '0500', DT_ALT: dtAlt && dtAlt <= dtFin ? dtAlt : dtIni,
			COD_NAT_CC: COD_NAT_CC[texto(c.TIPO_CONTA).toUpperCase()] || '09', IND_CTA: texto(c.ANA_SIN).toUpperCase() === 'S' ? 'S' : 'A',
			NIVEL: n(c.NIVEL) + 1, COD_CTA: codCta, NOME_CTA: cortar(c.NOME, 60) || codCta,
		});
	}
	linhas0500.sort((a, b) => a.COD_CTA.localeCompare(b.COD_CTA));
	return { linhas: linhas0500, contas };
}

/**
 * Registros do bloco 0, na ordem do arquivo (sem 0001 e 0990, que o escritor gera).
 * ctx = { filial, dtIni, dtFin ('AAAA-MM-DD'), codVer, opcoes: { finalidade '0'|'1', perfil 'A'|'B'|'C', apuracaoIpi,
 *         clasEstabInd, contador: { nome, cpf, crc, cnpj, cep, endereco, numero, complemento, bairro, fone, fax, email, codMun } } }
 * ref = Referencias com o que os demais blocos citaram.
 */
async function montar(ctx, ref) {
	const { filial, dtIni, dtFin, codVer, opcoes = {} } = ctx;
	const avisos = [];
	const registros = [];
	const empresa = ctx.empresa || await lerEmpresa(filial);
	if (!empresa) throw new Error(`Empresa ${filial} não encontrada.`);

	const industrial = !!opcoes.apuracaoIpi;
	const perfil = texto(opcoes.perfil || empresa.SPED_PERFIL_EMPRESA || 'A').toUpperCase();
	registros.push({
		REG: '0000', COD_VER: codVer, COD_FIN: String(opcoes.finalidade ?? '0'), DT_INI: dtIni, DT_FIN: dtFin,
		NOME: cortar(empresa.RAZAO_SOCIAL, 100), CNPJ: documento(empresa.CNPJ, 14), CPF: '', UF: texto(empresa.ESTADO).toUpperCase(),
		IE: inscricao(empresa.INSCRICAO), COD_MUN: municipio(empresa.COD_CIDADE_IBGE), IM: /^0*$/.test(alfanumerico(empresa.CMC)) ? '' : alfanumerico(empresa.CMC),
		SUFRAMA: suframa(empresa.SUFRAMA), IND_PERFIL: ['A', 'B', 'C'].includes(perfil) ? perfil : 'A', IND_ATIV: industrial ? '0' : '1',
	});
	if (industrial) {
		if (!opcoes.clasEstabInd) avisos.push({ reg: '0002', chave: String(filial), mensagem: 'classificação do estabelecimento industrial não informada: usada 00 (industrial - transformação)' });
		registros.push({ REG: '0002', CLAS_ESTAB_IND: String(opcoes.clasEstabInd || '00').padStart(2, '0') });
	}
	registros.push({
		REG: '0005', FANTASIA: cortar(empresa.NOME_FANTASIA || empresa.RAZAO_SOCIAL, 60), CEP: cep(empresa.CEP), END: cortar(empresa.ENDERECO, 60),
		NUM: cortar(empresa.NUMERO, 10), COMPL: cortar(empresa.COMPLEMENTO, 60), BAIRRO: cortar(empresa.BAIRRO, 60),
		FONE: telefone(empresa.TELEFONE), FAX: telefone(empresa.FAX), EMAIL: cortar(empresa.EMAIL, 255),
	});
	const c = opcoes.contador || {};
	const v = (chave, coluna) => (c[chave] !== undefined && c[chave] !== null ? c[chave] : empresa[coluna]);
	registros.push({
		REG: '0100', NOME: cortar(v('nome', 'NOME_CON'), 100), CPF: documento(v('cpf', 'CPF_CON'), 11), CRC: cortar(alfanumerico(v('crc', 'CRC_CON')), 15),
		CNPJ: documento(v('cnpj', 'CNPJ_CON'), 14), CEP: cep(v('cep', 'CEP_CON')), END: cortar(v('endereco', 'END_CON'), 60),
		NUM: cortar(v('numero', 'NUM_CON'), 10), COMPL: cortar(v('complemento', 'COM_CON'), 60), BAIRRO: cortar(v('bairro', 'BAI_CON'), 60),
		FONE: telefone(v('fone', 'TEL_CON')), FAX: telefone(v('fax', 'FAX_CON')), EMAIL: cortar(v('email', 'EMA_CON'), 255),
		COD_MUN: municipio(v('codMun', 'COD_CIDCON_IBGE')),
	});

	// 0150
	const codigosPart = [...ref.participantes.keys()].sort(ordemCodigo);
	const participantes = await lerParticipantes(codigosPart);
	for (const cod of codigosPart) {
		const p = participantes.get(cod);
		if (!p) { avisos.push({ reg: '0150', chave: cod, mensagem: `${cod[0] === 'C' ? 'cliente' : 'fornecedor'} ${cod.slice(1)} não cadastrado` }); continue; }
		registros.push(montar0150(cod, p, avisos));
	}

	// 0200 (+0205, 0220) e as unidades do 0190
	const unidades = new Map(); // sigla -> descrição
	const usarUnidade = (sigla, descricao) => { if (sigla && !unidades.has(sigla)) unidades.set(sigla, cortar(descricao, 255) || sigla); else if (sigla && descricao && unidades.get(sigla) === sigla) unidades.set(sigla, cortar(descricao, 255)); };
	const codigosItem = [...ref.itens.keys()].sort(ordemCodigo);
	const prodCods = codigosItem.filter((x) => x[0] === 'P').map((x) => Number(x.slice(1)));
	const servCods = codigosItem.filter((x) => x[0] === 'S').map((x) => Number(x.slice(1)));
	const produtos = await lerProdutos(prodCods);
	const servicos = await lerServicos(servCods);
	const cests = await lerCest(produtos);
	const alteracoes = await lerAlteracoes(prodCods, dtIni, dtFin);
	const itens = [];
	for (const cod of codigosItem) {
		const usadas = [...(ref.itens.get(cod) || [])].map(unidade).filter(Boolean);
		if (cod[0] === 'S') {
			const s = servicos.get(Number(cod.slice(1)));
			if (!s) { avisos.push({ reg: '0200', chave: cod, mensagem: `serviço ${cod.slice(1)} não cadastrado` }); continue; }
			const un = usadas[0] || 'UN';
			usarUnidade(un, un === 'UN' ? 'UNIDADE' : un);
			itens.push({ r: { REG: '0200', COD_ITEM: cod, DESCR_ITEM: cortar(s.APLICACAO, 255) || cod, COD_BARRA: '', UNID_INV: un, TIPO_ITEM: '09',
				COD_NCM: '', EX_IPI: '', COD_GEN: '', COD_LST: codLista(s.COD_LISTA), ALIQ_ICMS: '', CEST: '' }, filhos: [] });
			continue;
		}
		const p = produtos.get(Number(cod.slice(1)));
		if (!p) { avisos.push({ reg: '0200', chave: cod, mensagem: `produto ${cod.slice(1)} não cadastrado` }); continue; }
		const base = unidadeBase(p.unidades);
		const unidInv = base ? unidade(base.SIGLA) : 'UN';
		if (!base) avisos.push({ reg: '0200', chave: cod, mensagem: 'produto sem unidade cadastrada: usada UN' });
		usarUnidade(unidInv, base ? base.DESCRICAO : 'UNIDADE');
		const tipo = tipoItem(p);
		const ncm = algarismos(p.NCM);
		const ncmValido = ncm.length === 8 && !/^0+$/.test(ncm);
		if (!ncmValido && tipo !== '09') avisos.push({ reg: '0200', chave: cod, mensagem: 'produto sem NCM' });
		const ex = algarismos(p.EX);
		const r = {
			REG: '0200', COD_ITEM: cod, DESCR_ITEM: cortar(p.DESCRICAO, 255) || cod, COD_BARRA: base ? gtin(base.CODIGO_BARRAS) : '', UNID_INV: unidInv,
			TIPO_ITEM: tipo, COD_NCM: ncmValido ? ncm : '', EX_IPI: ex && !/^0+$/.test(ex) ? ex.slice(0, 3) : '', COD_GEN: ncmValido ? ncm.slice(0, 2) : '',
			COD_LST: '', ALIQ_ICMS: '', CEST: cests.get(Number(cod.slice(1))),
		};
		const filhos = [];
		// 0205: descrição anterior, sem períodos sobrepostos
		let fimAnterior = null;
		for (const a of alteracoes.get(Number(cod.slice(1))) || []) {
			const descr = cortar(a.DESCR_ANT_ITEM, 255);
			const ini = isoData(a.DT_INI);
			const fim = isoData(a.DT_FIM);
			if (!descr || !ini || !fim || ini > fim) continue;
			if (fimAnterior && ini <= fimAnterior) { avisos.push({ reg: '0205', chave: cod, mensagem: `alteração de ${ini} a ${fim} sobrepõe a anterior e ficou de fora` }); continue; }
			filhos.push({ REG: '0205', DESCR_ANT_ITEM: descr, DT_INI: ini, DT_FIM: fim, COD_ANT_ITEM: '' });
			fimAnterior = fim;
		}
		// 0220: unidades dos documentos diferentes da unidade do 0200
		const fatorBase = base ? (n(base.FATOR_QTDE) || 1) : 1;
		for (const sigla of [...new Set(usadas)].filter((u) => u !== unidInv).sort()) {
			const u = p.unidades.find((x) => unidade(x.SIGLA) === sigla);
			if (!u) { avisos.push({ reg: '0220', chave: cod, mensagem: `unidade ${sigla} usada no documento não está no cadastro do produto (unidade do 0200: ${unidInv})` }); continue; }
			usarUnidade(sigla, u.DESCRICAO);
			filhos.push({ REG: '0220', UNID_CONV: sigla, FAT_CONV: (n(u.FATOR_QTDE) || 1) / fatorBase, COD_BARRA: gtin(u.CODIGO_BARRAS) });
		}
		itens.push({ r, filhos });
	}
	// 0190 antes do 0200 (ordem do leiaute)
	for (const sigla of [...unidades.keys()].sort()) registros.push({ REG: '0190', UNID: sigla, DESCR: unidades.get(sigla) });
	for (const { r, filhos } of itens) registros.push(r, ...filhos);

	const posicao0300 = registros.length; // 0300/0305 entram aqui, depois de conhecidas as contas do 0500

	// 0400
	const codNat = [...ref.naturezas].sort((a, b) => a - b);
	const naturezas = await lerNaturezas(filial, codNat);
	for (const cod of codNat) {
		const t = naturezas.get(cod);
		if (!t) { avisos.push({ reg: '0400', chave: String(cod), mensagem: `transação ${cod} não cadastrada na empresa` }); continue; }
		registros.push({ REG: '0400', COD_NAT: String(cod), DESCR_NAT: cortar(t.NATUREZA, 255) || String(cod) });
	}
	// 0450 / 0460
	for (const [cod, txt] of [...ref.infComplementares].sort()) registros.push({ REG: '0450', COD_INF: cod, TXT: limparTexto(txt) });
	for (const [cod, txt] of [...ref.observacoes].sort()) registros.push({ REG: '0460', COD_OBS: cod, TXT: limparTexto(txt) });

	// 0500: contas citadas (H010)
	const { linhas: linhas0500, contas } = await montar0500([...(ref.contas || [])], dtIni, dtFin, avisos);
	registros.push(...linhas0500);

	// 0300/0305 (bens do CIAP) e 0600 (centros de custo deles)
	const bens = [...(ref.bens || new Map()).values()].sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
	const centros = new Map();
	const linhas0300 = [];
	for (const b of bens) {
		linhas0300.push({
			REG: '0300', COD_IND_BEM: b.codigo, IDENT_MERC: b.componente ? '2' : '1', DESCR_ITEM: cortar(b.descricao, 255) || b.codigo, COD_PRNC: '',
			COD_CTA: contas.get(b.conta) || '', NR_PARC: b.parcelas, _dispensar: ['COD_CTA'], // sem conta o bloco G já bloqueia
		});
		if (!b.centro) continue; // idem
		linhas0300.push({ REG: '0305', COD_CCUS: String(b.centro), FUNC: cortar(b.centroNome, 255) || String(b.centro), VIDA_UTIL: '' });
		if (!centros.has(b.centro)) centros.set(b.centro, { REG: '0600', DT_ALT: b.centroData && b.centroData <= dtFin ? b.centroData : dtIni, COD_CCUS: String(b.centro), CCUS: cortar(b.centroNome, 60) || String(b.centro) });
	}
	registros.splice(posicao0300, 0, ...linhas0300);
	registros.push(...[...centros.keys()].sort((a, b) => a - b).map((k) => centros.get(k)));

	const unidInv = new Map(itens.map(({ r }) => [r.COD_ITEM, r.UNID_INV]));
	return { registros, avisos: [...ref.avisos, ...avisos], empresa, unidInv, contas };
}

module.exports = { montar, montar0150, montar0500, lerServicos, lerAlteracoes, cep, municipio, suframa, ordemCodigo, lerEmpresa, lerParticipantes, lerProdutos, lerCest, unidade, documento, cpfValido, cnpjValido, gtin, inscricao, telefone, unidadeBase, codLista, TIPO_ITEM };
