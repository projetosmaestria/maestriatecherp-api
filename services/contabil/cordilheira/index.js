const zlib = require('zlib');
const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const parametrosCliente = require('../../../utils/parametros_cliente');
const { prefixo } = require('../../../utils/banco_empresa');
const { ErroLote, lerData, codigoReal } = require('../lote');
const { centavos, dataBr, nomeArquivo, montar, paraBytes } = require('./leiaute');
const { conferir } = require('./conferencia');

/*
 * Contábil e Escrita > Exportação > Cordilheira (SAX desktop: CONTABIL/forms_consulta/u_ConsultaExportacaoContabil.pas e
 * IMOBILIARIA/forms_filtro/u_FiltroGeracaoCordilheira.pas): regras, sem HTTP. Levantamento e decisões em
 * docs/contabil/exportacao_cordilheira/01_levantamento.md; o arquivo em ./leiaute.js e a conferência em ./conferencia.js.
 *
 * Tabelas (banco principal):
 *   contabil_lote_exportacao          o lote: empresa, período, arquivo, situação (A aberto, E encerrado) e totais;
 *   contabil_lote_mvto                LOTE_EXPORTACAO do lançamento: 0 = pendente;
 *   contabil_lote_exportacao_envio    o que foi enviado em cada lote (./envios.js);
 *   contabil_lote_exportacao_arquivo  o arquivo gerado, compactado. DATA_GERACAO diferente da do lote = refeito no desktop.
 *
 * Regras:
 *   - a prévia não grava nada; gerar cria os lotes e marca os lançamentos numa transação só: ou sai tudo, ou nada;
 *   - dois usuários não levam o mesmo lançamento: o UPDATE só marca o que ainda está pendente e, se faltar algum, desfaz;
 *   - o arquivo é montado com os lançamentos relidos depois de marcados;
 *   - lote encerrado não é refeito nem excluído; reabrir é outra ação, com permissão própria (no controller).
 * As regras quebradas viram ErroLote: invalido, nao_encontrado, em_uso e encerrado.
 */

const MAX_DIAS = 366;
const MAX_ARQUIVOS = 200;
const MAX_PREVIA = 500;
const PARTE = 1000;
const LOG = {
	tabela: 'contabil_lote_exportacao',
	entidade: 'Exportação contábil (Cordilheira)',
	rotulos: { empresa: 'Empresa', periodo: 'Período', arquivo: 'Arquivo', lancamentos: 'Lançamentos', total: 'Total', situacao: 'Situação' },
};

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataSql = (coluna, formato = '%Y-%m-%d') => `NULLIF(DATE_FORMAT(${coluna}, '${formato}'), '${formato === '%Y-%m-%d' ? '0000-00-00' : '0000-00-00 00:00:00'}')`;
const momentoSql = (coluna) => dataSql(coluna, '%Y-%m-%d %H:%i:%s');
const dinheiro = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const periodo = (r) => (r.data_inicial === r.data_final ? dataBr(r.data_inicial, '/') : `${dataBr(r.data_inicial, '/')} a ${dataBr(r.data_final, '/')}`);
const partes = (lista) => Array.from({ length: Math.ceil(lista.length / PARTE) }, (_, i) => lista.slice(i * PARTE, (i + 1) * PARTE));

/** Erro do banco em mensagem para o usuário: base sem o script ou outra geração ao mesmo tempo. */
function traduzir(erro) {
	const codigo = erro && (erro.original || erro.parent || {}).code;
	if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) {
		console.error('Cordilheira: estrutura ausente:', erro.message);
		return new ErroLote('invalido', 'Esta base ainda não tem as tabelas da exportação para o Cordilheira. Peça ao suporte para atualizar o banco (script_exportacao_cordilheira.sql).');
	}
	if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(codigo)) return conflito();
	return erro;
}
const conflito = () => new ErroLote('em_uso', 'Outra pessoa exportou ou alterou lançamentos deste período agora há pouco. Nada foi gerado: confira a prévia de novo.');
const comTraducao = (fn) => async (...args) => {
	try {
		return await fn(...args);
	} catch (erro) {
		throw traduzir(erro);
	}
};

// ---------------------------------------------------------------------------------------------------------------------
// Leitura

/** Empresas pedidas, com o CNPJ e o que entra no nome do arquivo; 404 se alguma não existir ou não for liberada. */
async function lerEmpresas(req, pedidas) {
	const codigos = [...new Set(pedidas)];
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const linhas = await consultar(`SELECT e.FILIAL codigo, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) nome, e.CNPJ cnpj
		FROM empresas e WHERE e.FILIAL IN (:codigos) ${cond} ORDER BY e.FILIAL`, { codigos });
	const achadas = new Set(linhas.map((l) => Number(l.codigo)));
	const faltando = codigos.filter((c) => !achadas.has(c));
	if (faltando.length) throw new ErroLote('nao_encontrado', `Empresa não encontrada: ${faltando.join(', ')}.`);

	const colunas = await parametrosCliente.colunasExistentes('empresa_parametros', ['cordilheira_sigla', 'cordilheira_dia_no_nome']).catch(() => []);
	const parametros = colunas.length === 2
		? await consultar('SELECT empresa_id codigo, cordilheira_sigla sigla, cordilheira_dia_no_nome dia FROM empresa_parametros WHERE empresa_id IN (:codigos)', { codigos })
		: [];
	const porEmpresa = new Map(parametros.map((p) => [Number(p.codigo), p]));
	return linhas.map((l) => {
		const p = porEmpresa.get(Number(l.codigo)) || {};
		return { codigo: Number(l.codigo), nome: l.nome || '', cnpj: String(l.cnpj || '').toUpperCase().replace(/[^0-9A-Z]/g, ''), sigla: p.sigla || '', dia: p.dia === 'S' };
	});
}

/** Empresas e período do corpo: { empresas: [1, 2], data_inicial, data_final, um_por_dia }. */
function lerPedido(corpo = {}) {
	const erros = [];
	const lista = (Array.isArray(corpo.empresas) ? corpo.empresas : String(corpo.empresas ?? '').split(',')).map((v) => Number(String(v).trim()));
	const empresas = lista.filter((n) => Number.isInteger(n) && n > 0);
	if (!empresas.length || empresas.length !== lista.length) erros.push('Escolha a empresa.');
	const inicial = lerData(corpo.data_inicial);
	const final = lerData(corpo.data_final);
	if (!inicial) erros.push('Informe a data inicial.');
	if (!final) erros.push('Informe a data final.');
	if (inicial && final) {
		if (final < inicial) erros.push('A data final é anterior à inicial.');
		else if ((Date.parse(final) - Date.parse(inicial)) / 86400000 >= MAX_DIAS) erros.push(`O período vai até ${MAX_DIAS} dias.`);
	}
	if (erros.length) throw new ErroLote('invalido', erros.join(' '), { erros });
	return { empresas: [...new Set(empresas)], inicial, final, umPorDia: ['1', 'S', 'true'].includes(String(corpo.um_por_dia)) };
}

/** Lançamentos pendentes da empresa no período (`lote` = 0) ou os já marcados com o lote, na ordem do desktop. */
async function lerLancamentos({ filial, inicial, final, lote = 0, refazendo = 0 }, transaction) {
	const linhas = await consultar(`SELECT m.ID_MVTO id, m.LIG_ID_LOTE lote_contabil, ${dataSql('lo.DATA_LANCAMENTO')} data, m.LIG_ID_DEBITO debito,
		m.LIG_ID_CREDITO credito, m.LIG_ID_HISTORICO historico_id, m.HISTORICO historico, m.VALOR valor
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.DEB_CRE = 'D' AND m.LOTE_EXPORTACAO = :lote ${lote ? '' : 'AND lo.FILIAL = :filial AND lo.DATA_LANCAMENTO BETWEEN :inicial AND :final'}
		ORDER BY m.ID_MVTO`, { lote, filial, inicial, final }, transaction);
	if (!linhas.length) return [];

	const contas = new Map();
	const historicos = new Map();
	const ids = (campos) => [...new Set(linhas.flatMap((l) => campos.map((c) => Number(l[c]))).filter((n) => n > 0))];
	for (const codigos of partes(ids(['debito', 'credito']))) {
		const plano = await consultar(`SELECT CODIGO id, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome, TRIM(COD_RELACIONAL) codigo
			FROM plano_contabil WHERE CODIGO IN (:codigos)`, { codigos }, transaction);
		plano.forEach((c) => contas.set(Number(c.id), { ...c, id: Number(c.id) }));
	}
	for (const codigos of partes(ids(['historico_id']))) {
		const lista = await consultar(`SELECT ID_HISTORICO id, TRIM(DESCRICAO) nome, TRIM(COD_RELACIONAL) codigo FROM contabil_historico
			WHERE ID_HISTORICO IN (:codigos)`, { codigos }, transaction);
		lista.forEach((h) => historicos.set(Number(h.id), { ...h, id: Number(h.id) }));
	}
	const anteriores = await lerEnviosAnteriores(linhas, lote || refazendo, transaction);

	return linhas.map((l) => {
		const conta = (id) => (id > 0 ? contas.get(id) || { id, cod_contabil: '', nome: 'fora do plano contábil', codigo: '' } : null);
		const h = Number(l.historico_id) > 0 ? historicos.get(Number(l.historico_id)) || null : null;
		return {
			id: Number(l.id), lote_contabil: Number(l.lote_contabil), data: l.data, valor: centavos(l.valor) / 100, historico: String(l.historico ?? ''),
			conta_debito: conta(Number(l.debito)), conta_credito: conta(Number(l.credito)), historico_padrao: h,
			lote_anterior: anteriores.get(Number(l.id)) || 0,
		};
	});
}

/**
 * Último lote em que o lançamento já foi enviado (Map lançamento → lote). No lote contábil recalculado os lançamentos
 * são recriados com outro número: vale o envio do mesmo lote contábil cujo lançamento não existe mais.
 */
async function lerEnviosAnteriores(linhas, loteAtual, transaction) {
	const mapa = new Map();
	const porContabil = new Map();
	const base = `SELECT %s chave, MAX(v.ID_LOTE) lote FROM contabil_lote_exportacao_envio v
		JOIN contabil_lote_exportacao x ON x.ID_LOTE = v.ID_LOTE WHERE v.ID_LOTE <> :atual`;
	for (const parte of partes(linhas)) {
		const enviados = await consultar(`${base.replace('%s', 'v.ID_MVTO')} AND v.ID_MVTO IN (:ids) GROUP BY v.ID_MVTO`,
			{ atual: loteAtual, ids: parte.map((l) => Number(l.id)) }, transaction);
		enviados.forEach((e) => mapa.set(Number(e.chave), Number(e.lote)));
	}
	for (const lotes of partes([...new Set(linhas.map((l) => Number(l.lote_contabil)))])) {
		const recriados = await consultar(`${base.replace('%s', 'v.ID_LOTE_CONTABIL')} AND v.ID_LOTE_CONTABIL IN (:lotes)
			AND NOT EXISTS (SELECT 1 FROM contabil_lote_mvto m WHERE m.ID_MVTO = v.ID_MVTO) GROUP BY v.ID_LOTE_CONTABIL`, { atual: loteAtual, lotes }, transaction);
		recriados.forEach((e) => porContabil.set(Number(e.chave), Number(e.lote)));
	}
	for (const l of linhas) {
		if (!mapa.has(Number(l.id)) && porContabil.has(Number(l.lote_contabil))) mapa.set(Number(l.id), porContabil.get(Number(l.lote_contabil)));
	}
	return mapa;
}

/** Lotes que já levaram os lançamentos da empresa no período (para explicar um período sem pendências). */
async function lotesDoPeriodo(empresas, inicial, final) {
	const linhas = await consultar(`SELECT DISTINCT m.LOTE_EXPORTACAO lote FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.DEB_CRE = 'D' AND m.LOTE_EXPORTACAO > 0 AND lo.FILIAL IN (:empresas) AND lo.DATA_LANCAMENTO BETWEEN :inicial AND :final
		ORDER BY 1 DESC LIMIT 20`, { empresas, inicial, final });
	return linhas.map((l) => Number(l.lote));
}

// ---------------------------------------------------------------------------------------------------------------------
// Prévia e geração

/** Arquivos do pedido, com os lançamentos: um por empresa ou, com um_por_dia, um por empresa e dia que tenha movimento. */
async function separar(pedido, empresas, transaction) {
	const arquivos = [];
	for (const empresa of empresas) {
		const lancamentos = await lerLancamentos({ filial: empresa.codigo, inicial: pedido.inicial, final: pedido.final }, transaction);
		if (!lancamentos.length) continue;
		if (!pedido.umPorDia) {
			arquivos.push({ empresa, inicial: pedido.inicial, final: pedido.final, lancamentos });
			continue;
		}
		const dias = new Map();
		for (const l of lancamentos) {
			if (!dias.has(l.data)) dias.set(l.data, []);
			dias.get(l.data).push(l);
		}
		for (const dia of [...dias.keys()].sort()) arquivos.push({ empresa, inicial: dia, final: dia, lancamentos: dias.get(dia) });
	}
	return arquivos;
}

function conferirArquivo({ empresa, inicial, final, lancamentos }) {
	const r = conferir(lancamentos);
	if (empresa.cnpj.length !== 14) {
		r.erros.unshift({ tipo: 'empresa_sem_cnpj', cadastro: 'empresas', codigo: empresa.codigo, qtd: 1, lancamentos: [], mensagem: `A empresa ${empresa.codigo} - ${empresa.nome} está sem um CNPJ válido no cadastro.` });
	}
	return {
		empresa: empresa.codigo, empresa_nome: empresa.nome, data_inicial: inicial, data_final: final, qtd_lancamentos: lancamentos.length,
		total: lancamentos.reduce((s, l) => s + centavos(l.valor), 0) / 100, linhas: r.linhas, erros: r.erros, avisos: r.avisos,
	};
}

/** 422 com as pendências de todos os arquivos, sem repetir a mesma conta em cada dia. */
function barrarErros(conferidos) {
	const erros = new Map();
	conferidos.forEach((c) => c.erros.forEach((e) => { if (!erros.has(e.mensagem)) erros.set(e.mensagem, e); }));
	if (!erros.size) return;
	const lista = [...erros.values()];
	throw new ErroLote('invalido', `Nada foi gerado. Corrija ${lista.length === 1 ? 'a pendência' : `as ${lista.length} pendências`} e gere de novo.`, { erros: lista.map((e) => e.mensagem), pendencias: lista });
}

async function barrarSemMovimento(pedido) {
	const lotes = await lotesDoPeriodo(pedido.empresas, pedido.inicial, pedido.final);
	const onde = lotes.length ? ` Os lançamentos do período já estão ${lotes.length === 1 ? `no lote ${lotes[0]}` : `nos lotes ${lotes.join(', ')}`}.` : '';
	throw new ErroLote('invalido', `Não há lançamentos pendentes de exportação neste período.${onde}`, { sem_movimento: true, lotes });
}

function barrarQuantidade(arquivos) {
	if (arquivos.length > MAX_ARQUIVOS) throw new ErroLote('invalido', `O pedido daria ${arquivos.length} arquivos e o limite é ${MAX_ARQUIVOS} por vez. Diminua o período.`);
}

/** Prévia: o que iria em cada arquivo, os totais e as pendências. Não grava nem reserva número de lote. */
async function previa(req, corpo) {
	const pedido = lerPedido(corpo);
	const empresas = await lerEmpresas(req, pedido.empresas);
	const arquivos = await separar(pedido, empresas);
	if (!arquivos.length) await barrarSemMovimento(pedido);
	barrarQuantidade(arquivos);
	const conferidos = arquivos.map(conferirArquivo);
	const comMovimento = new Set(conferidos.map((c) => c.empresa));
	const todos = arquivos.flatMap((a) => a.lancamentos.map((l) => ({ empresa: a.empresa.codigo, ...l })));
	return {
		arquivos: conferidos,
		qtd_lancamentos: todos.length,
		total: conferidos.reduce((s, c) => s + centavos(c.total), 0) / 100,
		pode_gerar: conferidos.every((c) => !c.erros.length),
		sem_movimento: empresas.filter((e) => !comMovimento.has(e.codigo)).map((e) => ({ codigo: e.codigo, nome: e.nome })),
		lancamentos: todos.slice(0, MAX_PREVIA),
	};
}

/**
 * Marca os lançamentos com o lote, monta o arquivo com eles relidos e grava o conteúdo e o que foi enviado. Se algum
 * deixou de estar pendente (outra geração, alteração ou exclusão), devolve o conflito e a transação é desfeita.
 */
async function gravarArquivo({ lote, momento, empresa, inicial, final, ids }, transaction) {
	for (const parte of partes(ids)) {
		await executar('UPDATE contabil_lote_mvto SET LOTE_EXPORTACAO = :lote WHERE ID_MVTO IN (:ids) AND LOTE_EXPORTACAO = 0', { lote, ids: parte }, transaction);
	}
	const lancamentos = await lerLancamentos({ lote }, transaction);
	if (lancamentos.length !== ids.length) throw conflito();
	const conferido = conferirArquivo({ empresa, inicial, final, lancamentos });
	barrarErros([conferido]);

	const arquivo = nomeArquivo({ lote, cnpj: empresa.cnpj, sigla: empresa.sigla, dia: empresa.dia, dataInicial: inicial, dataFinal: final });
	const { linhas, total } = montar({
		arquivo, cnpj: empresa.cnpj, dataInicial: inicial, dataFinal: final, hoje: momento.slice(0, 10),
		lancamentos: lancamentos.map((l) => ({
			data: l.data, debito: l.conta_debito.codigo, credito: l.conta_credito.codigo, historico_codigo: l.historico_padrao ? l.historico_padrao.codigo : 0,
			historico: l.historico, valor: l.valor,
		})),
	});
	// Sobras do lote: o que ele tinha antes de refazer, ou de um número que o MySQL reaproveitou
	await executar('DELETE FROM contabil_lote_exportacao_envio WHERE ID_LOTE = :lote', { lote }, transaction);
	await executar(`INSERT INTO contabil_lote_exportacao_envio (ID_LOTE, ID_MVTO, ID_LOTE_CONTABIL, VALOR)
		SELECT LOTE_EXPORTACAO, ID_MVTO, LIG_ID_LOTE, VALOR FROM contabil_lote_mvto WHERE LOTE_EXPORTACAO = :lote`, { lote }, transaction);
	await executar('REPLACE INTO contabil_lote_exportacao_arquivo (ID_LOTE, DATA_GERACAO, CONTEUDO) VALUES (:lote, :momento, :conteudo)',
		{ lote, momento, conteudo: zlib.gzipSync(paraBytes(linhas)) }, transaction);
	await executar(`UPDATE contabil_lote_exportacao SET DATA_INICIAL = :inicial, DATA_FINAL = :final, DATA_GERACAO = :momento, ARQUIVO_GERADO = :arquivo,
		QTD_LANCAMENTOS = :qtd, VALOR_TOTAL = :total WHERE ID_LOTE = :lote`, { lote, inicial, final, momento, arquivo, qtd: lancamentos.length, total }, transaction);
	return { lote, arquivo, avisos: conferido.avisos };
}

/** Gera os arquivos do pedido: um lote por arquivo, tudo ou nada. Devolve os lotes criados. */
async function gerar(req, corpo) {
	const pedido = lerPedido(corpo);
	const empresas = await lerEmpresas(req, pedido.empresas);
	const usuario = Number(req.userId) || 0;
	const gerados = await principal.transaction(async (transaction) => {
		const arquivos = await separar(pedido, empresas, transaction);
		if (!arquivos.length) return [];
		barrarQuantidade(arquivos);
		barrarErros(arquivos.map(conferirArquivo));
		const momento = agora();
		const lista = [];
		for (const a of arquivos) {
			const [id] = await principal.query(`INSERT INTO contabil_lote_exportacao (DATA_INICIAL, DATA_FINAL, DATA_GERACAO, LIG_ID_RESPONSAVEL, LIG_ID_FILIAL, STATUS)
				VALUES (:inicial, :final, :momento, :usuario, :filial, 'A')`, {
				replacements: { inicial: a.inicial, final: a.final, momento, usuario, filial: a.empresa.codigo }, type: QueryTypes.INSERT, transaction,
			});
			lista.push(await gravarArquivo({ lote: Number(id), momento, empresa: a.empresa, inicial: a.inicial, final: a.final, ids: a.lancamentos.map((l) => l.id) }, transaction));
		}
		return lista;
	});
	if (!gerados.length) await barrarSemMovimento(pedido);

	const lotes = [];
	for (const g of gerados) {
		const depois = await ler(req, g.lote);
		await registrarLog(req, 'I', depois, { depois });
		lotes.push({ ...depois, avisos: g.avisos });
	}
	return { lotes };
}

/** Gera de novo um lote aberto, com o mesmo número: solta os lançamentos dele e leva os pendentes do período. */
async function refazer(req, id, corpo = {}) {
	const lote = codigoReal(id);
	const antes = await ler(req, lote);
	const pedido = lerPedido({ empresas: [antes.empresa], data_inicial: corpo.data_inicial || antes.data_inicial, data_final: corpo.data_final || antes.data_final });
	const [empresa] = await lerEmpresas(req, pedido.empresas);
	const { avisos } = await principal.transaction(async (transaction) => {
		await travarAberto(lote, 'refeito', transaction);
		await executar('UPDATE contabil_lote_mvto SET LOTE_EXPORTACAO = 0 WHERE LOTE_EXPORTACAO = :lote', { lote }, transaction);
		const pendentes = await lerLancamentos({ filial: empresa.codigo, inicial: pedido.inicial, final: pedido.final, refazendo: lote }, transaction);
		// O lote não fica vazio: sem movimento, a transação desfaz e ele continua como estava
		if (!pendentes.length) throw new ErroLote('invalido', `Não há lançamentos para o lote ${lote} neste período. O lote continua como estava.`, { sem_movimento: true });
		barrarErros([conferirArquivo({ empresa, inicial: pedido.inicial, final: pedido.final, lancamentos: pendentes })]);
		return gravarArquivo({ lote, momento: agora(), empresa, inicial: pedido.inicial, final: pedido.final, ids: pendentes.map((l) => l.id) }, transaction);
	});
	const depois = await ler(req, lote);
	await registrarLog(req, 'A', depois, { antes, depois, nota: 'arquivo gerado de novo' });
	return { ...depois, avisos };
}

// ---------------------------------------------------------------------------------------------------------------------
// Lote

/** O lote (só de empresa liberada), com o que mudou nele depois da geração. */
async function ler(req, id) {
	const lote = codigoReal(id);
	const cond = await filiais.condicao(req, 'x.LIG_ID_FILIAL');
	const [l] = await consultar(`SELECT x.ID_LOTE lote, x.LIG_ID_FILIAL empresa, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) empresa_nome,
		${dataSql('x.DATA_INICIAL')} data_inicial, ${dataSql('x.DATA_FINAL')} data_final, ${momentoSql('x.DATA_GERACAO')} data_geracao,
		TRIM(x.ARQUIVO_GERADO) arquivo, x.STATUS situacao, x.QTD_LANCAMENTOS qtd_enviada, x.VALOR_TOTAL total_enviado, u.NOME responsavel,
		${momentoSql('x.DATA_ENCERRAMENTO')} data_encerramento, ue.NOME encerrado_por,
		(SELECT COUNT(*) FROM contabil_lote_mvto m WHERE m.LOTE_EXPORTACAO = x.ID_LOTE) qtd_atual,
		(SELECT COALESCE(SUM(m.VALOR), 0) FROM contabil_lote_mvto m WHERE m.LOTE_EXPORTACAO = x.ID_LOTE) total_atual,
		(SELECT COUNT(*) FROM contabil_lote_exportacao_envio v LEFT JOIN contabil_lote_mvto m ON m.ID_MVTO = v.ID_MVTO
			WHERE v.ID_LOTE = x.ID_LOTE AND COALESCE(m.LOTE_EXPORTACAO, 0) <> v.ID_LOTE) alterados_depois,
		${momentoSql('a.DATA_GERACAO')} arquivo_gerado_em
		FROM contabil_lote_exportacao x LEFT JOIN empresas e ON e.FILIAL = x.LIG_ID_FILIAL
		LEFT JOIN contabil_lote_exportacao_arquivo a ON a.ID_LOTE = x.ID_LOTE
		LEFT JOIN ${prefixo()}_publico.cad_vend u ON u.CODIGO = x.LIG_ID_RESPONSAVEL
		LEFT JOIN ${prefixo()}_publico.cad_vend ue ON ue.CODIGO = x.USUARIO_ENCERRAMENTO
		WHERE x.ID_LOTE = :lote ${cond}`, { lote });
	if (!l) throw new ErroLote('nao_encontrado', `Lote de exportação ${lote} não encontrado.`);
	// Gerado (ou refeito) no desktop: não há arquivo do SAX Web e os totais são os dos lançamentos marcados
	const daWeb = !!l.arquivo_gerado_em && l.arquivo_gerado_em === l.data_geracao;
	return {
		lote: Number(l.lote), empresa: Number(l.empresa), empresa_nome: l.empresa_nome || '', data_inicial: l.data_inicial, data_final: l.data_final,
		data_geracao: l.data_geracao, arquivo: l.arquivo || '', situacao: l.situacao === 'E' ? 'E' : 'A', situacao_nome: l.situacao === 'E' ? 'Encerrado' : 'Aberto',
		qtd_lancamentos: Number(daWeb ? l.qtd_enviada : l.qtd_atual) || 0, total: centavos(daWeb ? l.total_enviado : l.total_atual) / 100,
		responsavel: l.responsavel || '', data_encerramento: l.data_encerramento, encerrado_por: l.encerrado_por || '',
		alterados_depois: Number(l.alterados_depois) || 0, tem_arquivo: daWeb,
	};
}

/** Trava o lote na transação e confere se continua aberto. */
async function travarAberto(lote, acao, transaction) {
	const [l] = await consultar('SELECT STATUS situacao FROM contabil_lote_exportacao WHERE ID_LOTE = :lote FOR UPDATE', { lote }, transaction);
	if (!l) throw new ErroLote('nao_encontrado', `Lote de exportação ${lote} não encontrado.`);
	if (l.situacao === 'E') throw new ErroLote('encerrado', `O lote ${lote} está encerrado e não pode ser ${acao}. Reabra o lote antes.`);
}

/** Encerra o lote: o arquivo já foi para o Cordilheira. Atualiza a última exportação da Imobiliária, como o "Definitivo" do desktop. */
async function encerrar(req, id) {
	const lote = codigoReal(id);
	const antes = await ler(req, lote);
	if (!antes.qtd_lancamentos) throw new ErroLote('invalido', `O lote ${lote} não tem lançamentos: exclua o lote ou gere de novo.`);
	const momento = agora();
	await principal.transaction(async (transaction) => {
		await travarAberto(lote, 'encerrado', transaction);
		await executar("UPDATE contabil_lote_exportacao SET STATUS = 'E', DATA_ENCERRAMENTO = :momento, USUARIO_ENCERRAMENTO = :usuario WHERE ID_LOTE = :lote",
			{ lote, momento, usuario: Number(req.userId) || null }, transaction);
		// Empresa sem parâmetros da Imobiliária não tem a linha: nada a atualizar
		await executar(`UPDATE contabil_param_imobiliaria SET LOTE_EXPORTACAO = :lote, EXPORT_DEFINITIVO = 'S', DATA_INICIAL_EXPORT = :inicial,
			DATA_FINAL_EXPORT = :final, DATA_EXPORT_DEFINITIVO = :hoje WHERE LIG_ID_FILIAL = :filial`,
		{ lote, inicial: antes.data_inicial || '0000-00-00', final: antes.data_final || '0000-00-00', hoje: momento.slice(0, 10), filial: antes.empresa }, transaction);
	});
	const depois = await ler(req, lote);
	await registrarLog(req, 'A', depois, { antes, depois, nota: 'encerrado' });
	return depois;
}

/** Reabre o lote encerrado (permissão própria, no controller). A última exportação da Imobiliária fica como está. */
async function reabrir(req, id) {
	const lote = codigoReal(id);
	const antes = await ler(req, lote);
	await principal.transaction(async (transaction) => {
		const [l] = await consultar('SELECT STATUS situacao FROM contabil_lote_exportacao WHERE ID_LOTE = :lote FOR UPDATE', { lote }, transaction);
		if (!l || l.situacao !== 'E') throw new ErroLote('invalido', `O lote ${lote} não está encerrado.`);
		await executar("UPDATE contabil_lote_exportacao SET STATUS = 'A', DATA_ENCERRAMENTO = NULL, USUARIO_ENCERRAMENTO = NULL WHERE ID_LOTE = :lote", { lote }, transaction);
	});
	const depois = await ler(req, lote);
	await registrarLog(req, 'A', depois, { antes, depois, nota: 'reaberto' });
	return depois;
}

/** Exclui os lotes abertos, tudo ou nada, e devolve os lançamentos para a fila. */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))].sort((a, b) => a - b);
	if (!codigos.length) throw new ErroLote('invalido', 'Informe os lotes a excluir.');
	if (codigos.length > MAX_ARQUIVOS) throw new ErroLote('invalido', `Exclua até ${MAX_ARQUIVOS} lotes por vez.`);
	const registros = [];
	for (const codigo of codigos) registros.push(await ler(req, codigo));
	const encerrados = registros.filter((r) => r.situacao === 'E');
	if (encerrados.length) {
		throw new ErroLote('em_uso', `Nenhum lote foi excluído. Encerrados: ${encerrados.map((r) => r.lote).join(', ')}. Desmarque esses e exclua os demais.`,
			{ bloqueados: encerrados.map((r) => ({ codigo: r.lote, nome: `Lote ${r.lote} (${periodo(r)}, empresa ${r.empresa})`, usos: ['encerrado'] })) });
	}
	await principal.transaction(async (transaction) => {
		for (const lote of codigos) await travarAberto(lote, 'excluído', transaction);
		await executar('UPDATE contabil_lote_mvto SET LOTE_EXPORTACAO = 0 WHERE LOTE_EXPORTACAO IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contabil_lote_exportacao_envio WHERE ID_LOTE IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contabil_lote_exportacao_arquivo WHERE ID_LOTE IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contabil_lote_exportacao WHERE ID_LOTE IN (:codigos)', { codigos }, transaction);
	});
	for (const antes of registros) await registrarLog(req, 'E', antes, { antes });
	return registros;
}

/** Arquivo do lote, como foi gerado: { nome, conteudo (Buffer) }. */
async function arquivo(req, id) {
	const l = await ler(req, id);
	if (!l.tem_arquivo) {
		throw new ErroLote('nao_encontrado', `O arquivo do lote ${l.lote} foi gerado no SAX desktop e não está guardado aqui.${l.situacao === 'A' ? ' Gere o lote de novo para baixar por aqui.' : ''}`);
	}
	const [a] = await consultar('SELECT CONTEUDO conteudo FROM contabil_lote_exportacao_arquivo WHERE ID_LOTE = :lote', { lote: l.lote });
	return { nome: l.arquivo, conteudo: zlib.gunzipSync(a.conteudo) };
}

const paraLog = (r) => ({
	empresa: `${r.empresa} - ${r.empresa_nome}`, periodo: periodo(r), arquivo: r.arquivo, lancamentos: r.qtd_lancamentos, total: dinheiro(r.total), situacao: r.situacao_nome,
});
const registrarLog = (req, acao, r, { antes, depois, nota }) => auditoria.registrar(req, {
	...LOG, registroId: r.lote, acao, antes: antes && paraLog(antes), depois: depois && paraLog(depois),
	descricao: `Lote de exportação ${r.lote} - ${periodo(r)} - empresa ${r.empresa}${nota ? ` - ${nota}` : ''}`,
});

module.exports = {
	ErroLote, LOG, lerPedido,
	previa: comTraducao(previa), gerar: comTraducao(gerar), refazer: comTraducao(refazer), ler: comTraducao(ler), encerrar: comTraducao(encerrar),
	reabrir: comTraducao(reabrir), excluir: comTraducao(excluir), arquivo: comTraducao(arquivo),
};
