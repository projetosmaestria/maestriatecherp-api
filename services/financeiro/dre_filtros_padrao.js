const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { ErroDre } = require('./dre_calculo');

/*
 * Filtros padrão do modelo de DRE (Financeiro > Modelos de DRE, card "Filtros padrão no DRE"): empresas, projetos e
 * centros de custo que o DRE Gerencial já preenche ao escolher o modelo (o usuário pode trocar depois).
 * Ficam em dre_modelo.FILTRO_EMPRESAS / FILTRO_PROJETOS / FILTRO_CENTROS_CUSTO como listas de códigos separadas por
 * vírgula (scripts_banco/script_dre_modelo_filtros.sql). Em base sem as colunas tudo funciona como antes: a leitura
 * devolve null e a gravação ignora os filtros.
 *
 * Empresas: só as liberadas ao usuário (Colaboradores > Liberação de filial). Ao gravar, uma empresa não liberada
 * que já estava no modelo (gravada por outro usuário) é mantida; uma nova não liberada é recusada (422).
 */

const COLUNAS = { empresas: 'FILTRO_EMPRESAS', projetos: 'FILTRO_PROJETOS', centros_custo: 'FILTRO_CENTROS_CUSTO' };
const ROTULOS = { empresas: 'Empresas', projetos: 'Projetos', centros_custo: 'Centros de custo' };
const MAX_ITENS = 100;
const VERIFICAR_DE_NOVO_MS = 5 * 60 * 1000;

const P = () => bancoEmpresa.prefixo();
const consultarFin = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const consultarPrincipal = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

// Existência das colunas, por empresa: "sim" fica guardado; "não" é conferido de novo a cada 5 minutos
const estado = bancoEmpresa.porEmpresa(() => ({ colunas: null, conferidoEm: 0 }));

async function temColunas() {
	const e = estado();
	if (e.colunas === true || (e.colunas === false && Date.now() - e.conferidoEm < VERIFICAR_DE_NOVO_MS)) return e.colunas;
	try {
		const [r] = await consultarFin(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'dre_modelo' AND COLUMN_NAME IN ('FILTRO_EMPRESAS', 'FILTRO_PROJETOS', 'FILTRO_CENTROS_CUSTO')`, { banco: `${P()}_financeiro` });
		e.colunas = Number(r && r.qtd) === 3;
	} catch (erro) {
		e.colunas = false;
	}
	e.conferidoEm = Date.now();
	return e.colunas;
}

// Confere logo na primeira consulta de cada empresa: a grid e o filtro avançado (catálogos síncronos) já veem as colunas
require('../../databases/fachada').aoAbrirEmpresa(() => { temColunas().catch(() => {}); });

/** Resultado já conhecido da conferência (sem consultar): para os catálogos síncronos da grid e do filtro avançado. */
const colunasConhecidas = () => estado().colunas === true;

/** Lista de códigos inteiros positivos, sem repetição, de um array ou de um texto "1,2,3". */
function lerLista(valor) {
	if (valor === undefined || valor === null || valor === '') return [];
	const partes = Array.isArray(valor) ? valor : String(valor).split(',');
	return [...new Set(partes.map((c) => String(c).trim()).filter((c) => /^\d+$/.test(c)).map(Number).filter((c) => c > 0))];
}

const vazio = () => ({ empresas: [], projetos: [], centros_custo: [] });
const textoDaLista = (lista) => (lista.length ? lista.join(',') : null);
const temAlgum = (f) => !!f && (f.empresas.length + f.projetos.length + f.centros_custo.length) > 0;

/** Filtros gravados do modelo ({ empresas, projetos, centros_custo }) ou null quando a base não tem as colunas. */
async function ler(codigo) {
	if (!(await temColunas())) return null;
	const [linha] = await consultarFin(`SELECT FILTRO_EMPRESAS empresas, FILTRO_PROJETOS projetos, FILTRO_CENTROS_CUSTO centros_custo
		FROM \`${P()}_financeiro\`.dre_modelo WHERE CODIGO = :codigo`, { codigo });
	if (!linha) return null;
	return { empresas: lerLista(linha.empresas), projetos: lerLista(linha.projetos), centros_custo: lerLista(linha.centros_custo) };
}

/** Nome das empresas como nas listas do DRE (parâmetro "Nome das empresas nas listas"). */
async function nomesEmpresas(codigos) {
	if (!codigos.length) return new Map();
	let exibir = 'Z';
	try {
		const [p] = await consultarPrincipal('SELECT EXIBIR_NOME_FILIAL e FROM parametros LIMIT 1', {});
		if (p && ['R', 'F', 'Z'].includes(String(p.e || '').toUpperCase())) exibir = String(p.e).toUpperCase();
	} catch (e) { /* base sem a coluna: nome reduzido, como o desktop */ }
	const coluna = { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA', Z: 'NOME_REDUZ' }[exibir];
	const linhas = await consultarPrincipal(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM \`${P()}_principal\`.empresas WHERE FILIAL IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome, ativo: l.ativo === 'N' ? 'N' : 'S' }]));
}

async function nomesProjetos(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultarPrincipal(`SELECT ID_PROJETO codigo, TRIM(DESCRICAO) nome, COALESCE(ATIVO, 'S') ativo
		FROM \`${P()}_publico\`.projeto WHERE ID_PROJETO IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome, ativo: l.ativo === 'N' ? 'N' : 'S' }]));
}

async function nomesCentros(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultarPrincipal(`SELECT CODIGO codigo, TRIM(NOME) nome, COALESCE(ATIVO, 'S') ativo
		FROM \`${P()}_principal\`.centro_custo WHERE CODIGO IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome, ativo: l.ativo === 'N' ? 'N' : 'S' }]));
}

/**
 * Filtros com os nomes, para a tela: { empresas: [{ codigo, nome, ativo }], projetos, centros_custo,
 * empresas_nao_liberadas: quantidade gravada no modelo que o usuário não vê }. Código que não existe mais é ignorado.
 */
async function detalhar(req, filtros) {
	if (!filtros) return null;
	const lista = await filiais.permitidas(req);
	const visiveis = lista === null ? filtros.empresas : filtros.empresas.filter((f) => lista.includes(f));
	const [empresas, projetos, centros] = await Promise.all([nomesEmpresas(visiveis), nomesProjetos(filtros.projetos), nomesCentros(filtros.centros_custo)]);
	const montar = (codigos, nomes) => codigos.filter((c) => nomes.has(c)).map((c) => ({ codigo: c, nome: nomes.get(c).nome, ativo: nomes.get(c).ativo }));
	return {
		empresas: montar(visiveis, empresas),
		projetos: montar(filtros.projetos, projetos),
		centros_custo: montar(filtros.centros_custo, centros),
		empresas_nao_liberadas: filtros.empresas.length - visiveis.length,
	};
}

/**
 * Confere os filtros enviados (body.filtros_padrao = { empresas, projetos, centros_custo }) e devolve as listas
 * prontas para gravar, ou undefined quando não vieram (não mexe) ou a base não tem as colunas.
 * atuais: filtros já gravados (para manter as empresas não liberadas ao usuário). Lança ErroDre('invalido') com a lista.
 */
async function preparar(req, enviado, atuais) {
	if (enviado === undefined) return undefined;
	if (!(await temColunas())) return undefined;
	if (enviado !== null && (typeof enviado !== 'object' || Array.isArray(enviado))) {
		throw new ErroDre('invalido', 'Os filtros padrão vieram em formato inválido.', { erros: ['Os filtros padrão vieram em formato inválido.'] });
	}
	const pedido = enviado || {};
	const prontos = { empresas: lerLista(pedido.empresas), projetos: lerLista(pedido.projetos), centros_custo: lerLista(pedido.centros_custo) };
	const problemas = [];
	Object.keys(COLUNAS).forEach((k) => {
		if (prontos[k].length > MAX_ITENS) problemas.push(`Filtros padrão: escolha até ${MAX_ITENS} ${ROTULOS[k].toLowerCase()}.`);
	});

	const [empresas, projetos, centros] = await Promise.all([nomesEmpresas(prontos.empresas), nomesProjetos(prontos.projetos), nomesCentros(prontos.centros_custo)]);
	const faltando = (codigos, nomes) => codigos.filter((c) => !nomes.has(c));
	const e = faltando(prontos.empresas, empresas);
	const p = faltando(prontos.projetos, projetos);
	const c = faltando(prontos.centros_custo, centros);
	if (e.length) problemas.push(`Filtros padrão: empresa(s) que não existem: ${e.join(', ')}.`);
	if (p.length) problemas.push(`Filtros padrão: projeto(s) que não existem: ${p.join(', ')}.`);
	if (c.length) problemas.push(`Filtros padrão: centro(s) de custo que não existem: ${c.join(', ')}.`);

	// Empresas: só as liberadas; as não liberadas que já estavam no modelo ficam (o usuário não as vê na tela)
	const lista = await filiais.permitidas(req);
	if (lista !== null) {
		const anteriores = (atuais && atuais.empresas) || [];
		const novasProibidas = prontos.empresas.filter((f) => !lista.includes(f) && !anteriores.includes(f) && empresas.has(f));
		if (novasProibidas.length) {
			problemas.push(`Filtros padrão: empresa(s) não liberada(s) para você: ${novasProibidas.join(', ')}. Peça a liberação em Colaboradores &gt; Liberação de filial.`);
		}
		const mantidas = anteriores.filter((f) => !lista.includes(f) && !prontos.empresas.includes(f));
		prontos.empresas = [...prontos.empresas, ...mantidas];
	}
	if (problemas.length) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });
	return prontos;
}

/** Grava os filtros já conferidos por preparar() (null/undefined não mexe). */
async function gravar(codigo, prontos, transaction) {
	if (!prontos) return;
	await financeiro.query(`UPDATE \`${P()}_financeiro\`.dre_modelo SET FILTRO_EMPRESAS = :empresas, FILTRO_PROJETOS = :projetos,
		FILTRO_CENTROS_CUSTO = :centros WHERE CODIGO = :codigo`, {
		replacements: { empresas: textoDaLista(prontos.empresas), projetos: textoDaLista(prontos.projetos), centros: textoDaLista(prontos.centros_custo), codigo },
		transaction,
	});
}

/** Texto de cada filtro para a auditoria (nomes, não só códigos): { filtro_empresas, filtro_projetos, filtro_centros_custo }. */
async function paraLog(filtros) {
	if (!filtros) return {};
	const [empresas, projetos, centros] = await Promise.all([nomesEmpresas(filtros.empresas), nomesProjetos(filtros.projetos), nomesCentros(filtros.centros_custo)]);
	const texto = (codigos, nomes) => (codigos.length ? codigos.map((c) => (nomes.has(c) ? `${c} - ${nomes.get(c).nome}` : String(c))).join(', ') : 'nenhum');
	return {
		filtro_empresas: texto(filtros.empresas, empresas),
		filtro_projetos: texto(filtros.projetos, projetos),
		filtro_centros_custo: texto(filtros.centros_custo, centros),
	};
}

const ROTULOS_LOG = {
	filtro_empresas: 'Filtro padrão no DRE: empresas',
	filtro_projetos: 'Filtro padrão no DRE: projetos',
	filtro_centros_custo: 'Filtro padrão no DRE: centros de custo',
};

/**
 * Filtros do modelo para o DRE Gerencial aplicar: só as empresas liberadas (as demais contadas em empresas_ignoradas)
 * e só os códigos que ainda existem. { disponivel, tem_filtros, empresas, projetos, centros_custo, empresas_ignoradas }.
 */
async function paraDashboard(req, codigo) {
	const filtros = await ler(codigo);
	if (!filtros) return { disponivel: await temColunas(), tem_filtros: false, ...vazio(), empresas_ignoradas: 0 };
	const lista = await filiais.permitidas(req);
	const detalhe = await detalhar(req, filtros);
	// Empresas gravadas que não existem mais também são ignoradas, sem aviso
	const ignoradas = lista === null ? 0 : filtros.empresas.filter((f) => !lista.includes(f)).length;
	return {
		disponivel: true,
		tem_filtros: temAlgum(filtros),
		empresas: detalhe.empresas,
		projetos: detalhe.projetos,
		centros_custo: detalhe.centros_custo,
		empresas_ignoradas: ignoradas,
	};
}

module.exports = {
	COLUNAS, ROTULOS, ROTULOS_LOG, MAX_ITENS, temColunas, colunasConhecidas, lerLista, ler, detalhar, preparar, gravar, paraLog, paraDashboard, temAlgum,
};
