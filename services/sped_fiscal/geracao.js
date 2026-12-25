const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const trava = require('../contabil/fechamento_fiscal/trava');

/*
 * SPED Fiscal: histórico das gerações (tabela sped_geracao do banco principal, scripts_banco/script_sped_geracao.sql;
 * decisão 4 da etapa 2). A execução em segundo plano e o arquivo em disco ficam em execucao.js (parte 2c).
 *
 * Situações: P processando, C concluída, E erro, T transmitida. Regras (decisões 10, 13 e 14):
 *   - uma geração por empresa e período de cada vez: com outra em P, a nova é recusada (409); uma P parada há mais de
 *     2 horas (API reiniciada no meio) é encerrada como erro antes de conferir;
 *   - substituto (finalidade 1) só com uma original concluída ou transmitida do período (a mais recente vira a
 *     ID_GERACAO_ORIGINAL); nova original recusada quando o período já tem uma transmitida;
 *   - "transmitida" só a partir de concluída (data e recibo opcional); nada é apagado; é ela que marca as parcelas do
 *     CIAP do arquivo como usadas (blocoG.marcarUsadas).
 */

const PRI = bancoEmpresa.banco('principal');
const SITUACOES = { P: 'Processando', C: 'Concluída', E: 'Erro', T: 'Transmitida' };

const doisDig = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())} ${doisDig(d.getHours())}:${doisDig(d.getMinutes())}:${doisDig(d.getSeconds())}`;
}

const sha256 = (conteudo) => crypto.createHash('sha256').update(conteudo).digest('hex');

function json(valor) {
	if (valor === null || valor === undefined) return null;
	return typeof valor === 'string' ? valor : JSON.stringify(valor);
}

function lerJson(texto) {
	if (!texto) return null;
	try { return JSON.parse(texto); } catch (e) { return null; }
}

function formatar(l) {
	if (!l) return null;
	return { ...l, OPCOES: lerJson(l.OPCOES), TOTAIS: lerJson(l.TOTAIS), SITUACAO_DESCRICAO: SITUACOES[l.SITUACAO] || l.SITUACAO };
}

class ErroGeracao extends Error {
	constructor(message, status = 409) {
		super(message);
		this.status = status;
	}
}
const HORAS_TRAVADA = 2;
const mesAno = (ano, mes) => `${String(mes).padStart(2, '0')}/${ano}`;

/**
 * Confere as regras e abre a geração (P) numa transação com as gerações do período travadas (SELECT ... FOR UPDATE).
 * d = { filial, ano, mes, dtIni, dtFin, finalidade, perfil, codVer, opcoes, usuario }. Devolve { id, idOriginal }.
 */
async function abrir(d) {
	return principal.transaction(async (transaction) => {
		await trava.exigirAberto([{ filial: d.filial, mes: `${d.ano}-${String(d.mes).padStart(2, '0')}` }], 'gerar o SPED Fiscal', (m) => new ErroGeracao(m), transaction);
		const linhas = await principal.query(`SELECT ID, FINALIDADE, SITUACAO, DATA_INICIO FROM ${PRI}.sped_geracao
			WHERE FILIAL = :filial AND ANO = :ano AND MES = :mes ORDER BY ID DESC FOR UPDATE`, {
			replacements: { filial: Number(d.filial), ano: Number(d.ano), mes: Number(d.mes) }, type: QueryTypes.SELECT, transaction,
		});
		const limite = Date.now() - HORAS_TRAVADA * 3600 * 1000;
		for (const l of linhas.filter((x) => x.SITUACAO === 'P')) {
			const inicio = new Date(String(l.DATA_INICIO).replace(' ', 'T')).getTime();
			if (Number.isFinite(inicio) && inicio < limite) {
				await falhar(l.ID, `Geração interrompida (mais de ${HORAS_TRAVADA} horas em processamento).`, transaction);
				l.SITUACAO = 'E';
			}
		}
		if (linhas.some((x) => x.SITUACAO === 'P')) throw new ErroGeracao(`Já há uma geração do SPED Fiscal de ${mesAno(d.ano, d.mes)} em andamento nesta empresa. Aguarde o aviso no sino.`);
		const finalidade = String(d.finalidade ?? '0');
		let idOriginal = null;
		if (finalidade === '0' && linhas.some((x) => x.SITUACAO === 'T')) {
			throw new ErroGeracao(`O SPED Fiscal de ${mesAno(d.ano, d.mes)} já foi transmitido: para corrigir, gere um arquivo substituto.`);
		}
		if (finalidade === '1') {
			const original = linhas.find((x) => String(x.FINALIDADE) === '0' && ['C', 'T'].includes(x.SITUACAO));
			if (!original) throw new ErroGeracao(`O arquivo substituto precisa de uma geração original concluída de ${mesAno(d.ano, d.mes)}.`);
			idOriginal = original.ID;
		}
		const id = await criar({ ...d, finalidade, idOriginal }, transaction);
		return { id, idOriginal };
	});
}

/** Marca como transmitida (só a concluída). dados = { data ('AAAA-MM-DD' ou com hora; padrão agora), recibo } */
async function marcarTransmitida(id, dados = {}) {
	const atual = await ler(id);
	if (!atual) throw new ErroGeracao('Geração não encontrada.', 404);
	if (atual.SITUACAO !== 'C') throw new ErroGeracao(atual.SITUACAO === 'T' ? 'Esta geração já está marcada como transmitida.' : 'Só um arquivo concluído pode ser marcado como transmitido.', 409);
	const data = String(dados.data || '').trim();
	if (data && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(data)) throw new ErroGeracao('Data da transmissão inválida.', 422);
	const recibo = String(dados.recibo || '').trim();
	if (recibo.length > 60) throw new ErroGeracao('O número do recibo tem no máximo 60 caracteres.', 422);
	const gravar = (transaction) => principal.query(`UPDATE ${PRI}.sped_geracao SET SITUACAO = 'T', DATA_TRANSMISSAO = :data, RECIBO = :recibo WHERE ID = :id AND SITUACAO = 'C'`, {
		replacements: { id: Number(id), data: data ? (data.length === 10 ? `${data} 00:00:00` : data) : agora(), recibo: recibo || null }, type: QueryTypes.UPDATE, transaction,
	});
	const { ciap, blocoK } = (atual.TOTAIS && atual.TOTAIS.resumo) || {};
	const comCiap = !!ciap && (ciap.parcelas || []).length > 0;
	if (comCiap || blocoK) {
		await principal.transaction(async (transaction) => {
			if (blocoK && await require('./blocoK').mudouDepois(blocoK, transaction)) throw new ErroGeracao('O estoque do bloco K mudou depois deste arquivo. Gere o arquivo de novo e transmita o novo.', 409);
			await gravar(transaction);
			if (comCiap) await require('./blocoG').marcarUsadas(id, ciap, transaction);
		});
	} else await gravar();
	return ler(id);
}

/** Abre a geração (situação P). d = { filial, ano, mes, dtIni, dtFin, finalidade, perfil, codVer, opcoes, usuario, idOriginal } */
async function criar(d, transaction) {
	if (!['0', '1'].includes(String(d.finalidade ?? '0'))) throw new Error('Finalidade inválida (0 original, 1 substituto).');
	if (String(d.finalidade) === '1' && !d.idOriginal) throw new Error('O arquivo substituto precisa da geração original.');
	const [id] = await principal.query(`INSERT INTO ${PRI}.sped_geracao
		(FILIAL, ANO, MES, DT_INI, DT_FIN, FINALIDADE, PERFIL, COD_VER, OPCOES, LIG_ID_USUARIO, DATA_INICIO, SITUACAO, ID_GERACAO_ORIGINAL)
		VALUES (:filial, :ano, :mes, :dtIni, :dtFin, :finalidade, :perfil, :codVer, :opcoes, :usuario, :agora, 'P', :idOriginal)`, {
		replacements: {
			filial: Number(d.filial), ano: Number(d.ano), mes: Number(d.mes), dtIni: d.dtIni, dtFin: d.dtFin, finalidade: String(d.finalidade ?? '0'),
			perfil: String(d.perfil || 'A'), codVer: d.codVer, opcoes: json(d.opcoes || {}), usuario: Number(d.usuario) || null, agora: agora(),
			idOriginal: d.idOriginal ? Number(d.idOriginal) : null,
		},
		type: QueryTypes.INSERT, transaction,
	});
	return id;
}

/** Conclui (situação C) com o arquivo gravado. r = { arquivo, nomeArquivo, conteudo (Buffer) ou tamanho+sha256, qtdLinhas, totais, mensagem } */
async function concluir(id, r, transaction) {
	const tamanho = r.conteudo ? r.conteudo.length : (r.tamanho ?? null);
	const hash = r.conteudo ? sha256(r.conteudo) : (r.sha256 || null);
	await principal.query(`UPDATE ${PRI}.sped_geracao SET SITUACAO = 'C', DATA_FIM = :agora, ARQUIVO = :arquivo, NOME_ARQUIVO = :nome,
		TAMANHO_ARQUIVO = :tamanho, SHA256 = :hash, QTD_LINHAS = :qtdLinhas, TOTAIS = :totais, MENSAGEM_ERRO = :mensagem
		WHERE ID = :id AND SITUACAO = 'P'`, {
		replacements: { id: Number(id), agora: agora(), arquivo: r.arquivo || null, nome: r.nomeArquivo || null, tamanho, hash,
			qtdLinhas: r.qtdLinhas ?? null, totais: json(r.totais), mensagem: r.mensagem || null },
		type: QueryTypes.UPDATE, transaction,
	});
}

/** Encerra com erro (situação E). */
async function falhar(id, mensagem, transaction) {
	await principal.query(`UPDATE ${PRI}.sped_geracao SET SITUACAO = 'E', DATA_FIM = :agora, MENSAGEM_ERRO = :mensagem WHERE ID = :id AND SITUACAO = 'P'`, {
		replacements: { id: Number(id), agora: agora(), mensagem: String(mensagem || 'Erro na geração.').slice(0, 60000) },
		type: QueryTypes.UPDATE, transaction,
	});
}

async function ler(id) {
	const [l] = await principal.query(`SELECT * FROM ${PRI}.sped_geracao WHERE ID = :id`, { replacements: { id: Number(id) }, type: QueryTypes.SELECT });
	return formatar(l);
}

/**
 * Gerações das empresas (e do período/situação, se informados), das mais novas para as mais antigas.
 * { filial | filiais: [..], ano, mes, situacao, inicio, limite } -> { total, linhas }
 */
async function listar({ filial, filiais, ano, mes, situacao, inicio = 0, limite = 50 } = {}) {
	const lista = filiais ? filiais.map(Number) : [Number(filial)];
	if (!lista.length) return { total: 0, linhas: [] };
	const filtros = ['G.FILIAL IN (:lista)'];
	if (ano) filtros.push('G.ANO = :ano');
	if (mes) filtros.push('G.MES = :mes');
	if (situacao && SITUACOES[situacao]) filtros.push('G.SITUACAO = :situacao');
	const repl = { lista, ano: Number(ano) || null, mes: Number(mes) || null, situacao: situacao || null };
	const [t] = await principal.query(`SELECT COUNT(*) n FROM ${PRI}.sped_geracao G WHERE ${filtros.join(' AND ')}`, { replacements: repl, type: QueryTypes.SELECT });
	const linhas = await principal.query(`SELECT G.ID, G.FILIAL, G.ANO, G.MES, G.DT_INI, G.DT_FIN, G.FINALIDADE, G.PERFIL, G.COD_VER, G.LIG_ID_USUARIO, G.DATA_INICIO, G.DATA_FIM,
		G.DATA_TRANSMISSAO, G.RECIBO, G.SITUACAO, G.NOME_ARQUIVO, G.TAMANHO_ARQUIVO, G.SHA256, G.QTD_LINHAS, G.ID_GERACAO_ORIGINAL
		FROM ${PRI}.sped_geracao G WHERE ${filtros.join(' AND ')} ORDER BY G.ID DESC LIMIT :inicio, :limite`, {
		replacements: { ...repl, inicio: Math.max(Number(inicio) || 0, 0), limite: Math.min(Math.max(Number(limite) || 50, 1), 500) },
		type: QueryTypes.SELECT,
	});
	return { total: Number(t && t.n) || 0, linhas: linhas.map(formatar) };
}

const ORDENACOES = {
	periodo: ['G.ANO', 'G.MES'], empresa: ['G.FILIAL'], finalidade: ['G.FINALIDADE'], situacao: ['G.SITUACAO'], data_inicio: ['G.DATA_INICIO'],
	usuario: ['G.LIG_ID_USUARIO'], data_transmissao: ['G.DATA_TRANSMISSAO'], recibo: ['G.RECIBO'], versao_leiaute: ['G.COD_VER'], perfil: ['G.PERFIL'],
	linhas: ['G.QTD_LINHAS'], tamanho: ['G.TAMANHO_ARQUIVO'], nome_arquivo: ['G.NOME_ARQUIVO'], data_fim: ['G.DATA_FIM'], codigo: ['G.ID'],
};

function ordenacaoTela(ordemPedida, extras) {
	const desempate = 'G.ID DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/**
 * Listagem da tela (histórico das gerações) no padrão das listagens: só as empresas liberadas ao usuário, busca
 * (período "11/2026", nome do arquivo, recibo ou usuário), empresa, ano, mês, período (de/até AAAA-MM), situação (uma
 * ou várias, separadas por vírgula), finalidade, filtro avançado, colunas escolhidas, ordem e página.
 * Devolve { total } com somente_total=1, senão { total, linhas } (linhas como as de ler(), com EMPRESA, USUARIO e col_*).
 * Lança ErroGeracao(422) com o filtro avançado inválido.
 */
async function listarTela(req, q = {}) {
	const filiais = require('../../utils/filiais_usuario');
	const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
	const colunasGrid = require('../../utils/colunas_grid');
	const filtros = require('../../controllers/contabil/sped_fiscal_filtros');
	const where = [`1 = 1${await filiais.condicao(req, 'G.FILIAL')}`];
	const repl = {};
	const num = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
	if (num(q.filial || q.empresa)) { where.push('G.FILIAL = :filial'); repl.filial = num(q.filial || q.empresa); }
	if (num(q.ano)) { where.push('G.ANO = :ano'); repl.ano = num(q.ano); }
	if (num(q.mes)) { where.push('G.MES = :mes'); repl.mes = num(q.mes); }
	const anoMes = (v) => (/^\d{4}-\d{2}$/.test(String(v || '')) ? String(v) : null);
	if (anoMes(q.periodo_inicio)) { where.push("CONCAT(G.ANO, '-', LPAD(G.MES, 2, '0')) >= :pIni"); repl.pIni = anoMes(q.periodo_inicio); }
	if (anoMes(q.periodo_fim)) { where.push("CONCAT(G.ANO, '-', LPAD(G.MES, 2, '0')) <= :pFim"); repl.pFim = anoMes(q.periodo_fim); }
	const situacoes = String(q.situacao || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => SITUACOES[s]);
	if (situacoes.length) { where.push('G.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (['0', '1'].includes(String(q.finalidade ?? ''))) { where.push('G.FINALIDADE = :finalidade'); repl.finalidade = String(q.finalidade); }
	const t = String(q.texto ?? '').replace(/\s+/g, ' ').trim();
	if (t) {
		const partes = ['G.NOME_ARQUIVO LIKE :busca', 'G.RECIBO LIKE :busca', `${filtros.SQL.EMPRESA} LIKE :busca`, `${filtros.SQL.USUARIO()} LIKE :busca`, `${filtros.SQL.PERIODO} LIKE :busca`];
		repl.busca = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		where.push(`(${partes.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroGeracao(erro.message, 422);
			throw erro;
		}
	}
	const from = `${PRI}.sped_geracao G LEFT JOIN ${PRI}.empresas e ON e.FILIAL = G.FILIAL`;
	const condicao = where.join(' AND ');
	const [t0] = await principal.query(`SELECT COUNT(*) n FROM ${from} WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT });
	const total = Number(t0 && t0.n) || 0;
	if (String(q.somente_total) === '1') return { total };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined && q.length === undefined ? 50 : parseInt(q.limit ?? q.length, 10);
	const pagina = limite > 0 ? ` LIMIT ${Math.min(limite, 1000)} OFFSET ${Math.max(parseInt(q.offset ?? q.start, 10) || 0, 0)}` : '';
	const linhas = await principal.query(`SELECT G.ID, G.FILIAL, G.ANO, G.MES, G.DT_INI, G.DT_FIN, G.FINALIDADE, G.PERFIL, G.COD_VER, G.LIG_ID_USUARIO,
		G.DATA_INICIO, G.DATA_FIM, G.DATA_TRANSMISSAO, G.RECIBO, G.SITUACAO, G.NOME_ARQUIVO, G.TAMANHO_ARQUIVO, G.SHA256, G.QTD_LINHAS,
		G.ID_GERACAO_ORIGINAL, ${filtros.SQL.EMPRESA} EMPRESA, ${filtros.SQL.USUARIO()} USUARIO${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${from} WHERE ${condicao} ORDER BY ${ordenacaoTela(q.ordem, extras)}${pagina}`, { replacements: repl, type: QueryTypes.SELECT });
	return { total, linhas: linhas.map(formatar) };
}

/** Última geração concluída ou transmitida do mês anterior (para os saldos credores a transportar). */
async function anterior(filial, ano, mes) {
	const a = Number(mes) === 1 ? Number(ano) - 1 : Number(ano);
	const m = Number(mes) === 1 ? 12 : Number(mes) - 1;
	const [l] = await principal.query(`SELECT ID, TOTAIS FROM ${PRI}.sped_geracao WHERE FILIAL = :filial AND ANO = :a AND MES = :m AND SITUACAO IN ('C', 'T')
		ORDER BY (SITUACAO = 'T') DESC, ID DESC LIMIT 1`, { replacements: { filial: Number(filial), a, m }, type: QueryTypes.SELECT });
	return l ? formatar(l) : null;
}

module.exports = { abrir, criar, concluir, falhar, marcarTransmitida, ler, listar, listarTela, anterior, sha256, agora, ErroGeracao, SITUACOES };
