const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Novidades do SAX Web: o modal que aparece quando o usuário entra num módulo, com o que há de novo no sistema
 * (funcionalidade ou tela nova; correção não entra). Tabelas no banco público da empresa (scripts_banco/script_novidades.sql):
 *
 *   novidade               título, descrição, link da wiki, módulo (numeração do menu do SAX Web; 0 = todos), período
 *                          (DATA_INICIO a DATA_FIM: no dia seguinte ao fim já não aparece) e origem:
 *                            M = cadastrada na tela Parâmetros e Configurações > Novidades (só desta empresa);
 *                            X = Xkey, da pasta novidades/ deste repositório (todas as empresas; só consulta na tela).
 *   novidade_imagem        de 1 a 3 prints (MEDIUMBLOB), na ordem de exibição.
 *   novidade_visualizacao  quem já viu (o modal mostra só o que o usuário ainda não viu).
 *
 * As novidades da Xkey ficam em novidades/<AAAA-MM-DD>-<assunto>/novidade.json com os prints ao lado (regras em
 * novidades/README.md). Na primeira vez que cada empresa é aberta (e antes de cada consulta, enquanto não deu certo),
 * a API cria as tabelas que faltam e copia para o banco as novidades da pasta que mudaram (pela versão = MD5 dos arquivos).
 * Novidade que sai da pasta fica inativa.
 */

const PASTA_CATALOGO = path.join(__dirname, '..', '..', 'novidades');
const CHAVE_CATALOGO = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*$/;

const MIN_IMAGENS = 1;
const MAX_IMAGENS = 3;
const MAX_IMAGEM = 2 * 1024 * 1024;
const MAX_TITULO = 120;
const MAX_DESCRICAO = 4000;
const MAX_LINK = 255;
const MAX_NOME_IMAGEM = 150;
// Quantas novidades o modal mostra de uma vez (as mais recentes primeiro)
const MAX_PENDENTES = 10;

const FORMATOS = { 'image/png': 'PNG', 'image/jpeg': 'JPG', 'image/webp': 'WebP', 'image/gif': 'GIF' };

// Módulos do menu do SAX Web (saxweb-front app/Libraries/MapaTelas.php, MODULOS); os contratados à parte têm outros códigos
const MODULOS = {
	0: 'Todos os módulos',
	1: 'Venda e Faturamento',
	2: 'Compra e Estoque',
	3: 'Financeiro',
	4: 'Contábil e Escrita',
	5: 'Pedagogia',
	6: 'CRM',
	7: 'Gerenciamento de Projetos',
	8: 'Imobiliária',
	9: 'PPCP',
	10: 'Editora',
	11: 'Parâmetros e Configurações',
	13: 'Shopping', // o 12 é de um módulo contratado à parte (Food)
	14: 'BI', // até 28/12/2026 os painéis ficavam no módulo 6 (CRM e BI)
};
const nomeModulo = (codigo) => MODULOS[Number(codigo)] || `Módulo ${Number(codigo)}`;

const ORIGENS = { M: 'Cadastrada na empresa', X: 'MaestriaTech' };
// Situação do período: I inativa, F agendada (ainda não começou), V no ar, E encerrada
const SITUACOES = { V: 'No ar', F: 'Agendada', E: 'Encerrada', I: 'Inativa' };

class ErroNovidade extends Error {
	constructor(tipo, message, detalhes = {}) {
		super(message);
		this.tipo = tipo;
		Object.assign(this, detalhes);
	}
}
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, somente_leitura: 409 };

/* ------------------------------------------------------------------------------------------------------------------
 * Datas (hora local da API: o MySQL pode estar em outro fuso)
 * ------------------------------------------------------------------------------------------------------------------ */

const p2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	const data = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
	return { data, dataHora: `${data} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` };
}
const hoje = () => agora().data;

/** "AAAA-MM-DD" válido (ou "DD/MM/AAAA") -> "AAAA-MM-DD"; senão ''. */
function dataValida(valor) {
	let v = String(valor ?? '').trim();
	const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
	if (br) v = `${br[3]}-${br[2]}-${br[1]}`;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
	if (!m) return '';
	const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100 ? v : '';
}
const dataBr = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');

/* ------------------------------------------------------------------------------------------------------------------
 * Imagens
 * ------------------------------------------------------------------------------------------------------------------ */

/** Tipo da imagem pelos bytes iniciais (nunca pela extensão). */
function tipoImagem(b) {
	if (!b || b.length < 12) return '';
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
	if (b.slice(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
	return '';
}

const tamanhoTexto = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const nomeArquivo = (v, padrao) => String(v ?? '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, MAX_NOME_IMAGEM) || padrao;

/** Imagem em base64 (com ou sem o prefixo data:...;base64,) -> { imagem } ou { problema }. */
function lerImagemBase64(item, posicao) {
	const nome = nomeArquivo(item && item.nome, `print-${posicao}`);
	const texto = String((item && item.conteudo) || '').trim();
	if (!texto) return { problema: `Print ${posicao} (${nome}): arquivo vazio.` };
	const prefixo = /^data:([^;,]*)(;base64)?,/i.exec(texto);
	if (prefixo && /svg/i.test(prefixo[1])) return { problema: `Print ${posicao} (${nome}): imagem SVG não é aceita. Envie PNG, JPG, WebP ou GIF.` };
	const base64 = (prefixo ? texto.slice(prefixo[0].length) : texto).replace(/\s/g, '');
	if (base64.length > Math.ceil(MAX_IMAGEM / 3) * 4 + 4) return { problema: `Print ${posicao} (${nome}): a imagem deve ter até 2 MB (enviada: ${tamanhoTexto(Math.floor(base64.length * 3 / 4))}).` };
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { problema: `Print ${posicao} (${nome}): imagem inválida. Envie PNG, JPG, WebP ou GIF.` };
	const conteudo = Buffer.from(base64, 'base64');
	return imagemDoBuffer(conteudo, nome, posicao);
}

function imagemDoBuffer(conteudo, nome, posicao) {
	if (!conteudo || !conteudo.length) return { problema: `Print ${posicao} (${nome}): arquivo vazio.` };
	if (conteudo.length > MAX_IMAGEM) return { problema: `Print ${posicao} (${nome}): a imagem deve ter até 2 MB (enviada: ${tamanhoTexto(conteudo.length)}).` };
	const tipo = tipoImagem(conteudo);
	if (!tipo) return { problema: `Print ${posicao} (${nome}): formato não aceito. Envie PNG, JPG, WebP ou GIF.` };
	return { imagem: { nome, tipo, tamanho: conteudo.length, conteudo } };
}

/**
 * Lista final de prints do formulário, na ordem de exibição: [{ id }] para manter um print já gravado e
 * [{ nome, conteudo }] para um novo. `existentes` = ids dos prints atuais da novidade.
 * Devolve { imagens: [{ id } | { nome, tipo, tamanho, conteudo }], problemas }.
 */
function lerImagens(lista, existentes = []) {
	const problemas = [];
	const imagens = [];
	const brutas = Array.isArray(lista) ? lista : [];
	const mantidas = new Set();
	brutas.slice(0, MAX_IMAGENS + 1).forEach((item, i) => {
		const posicao = i + 1;
		const id = Number(item && item.id) || 0;
		if (id) {
			if (!existentes.includes(id)) problemas.push(`Print ${posicao}: não pertence a esta novidade.`);
			else if (mantidas.has(id)) problemas.push(`Print ${posicao}: repetido.`);
			else { mantidas.add(id); imagens.push({ id }); }
			return;
		}
		const lido = lerImagemBase64(item, posicao);
		if (lido.problema) problemas.push(lido.problema);
		else imagens.push(lido.imagem);
	});
	if (brutas.length < MIN_IMAGENS) problemas.push('Inclua pelo menos 1 print da novidade.');
	if (brutas.length > MAX_IMAGENS) problemas.push(`Inclua no máximo ${MAX_IMAGENS} prints.`);
	return { imagens, problemas };
}

/* ------------------------------------------------------------------------------------------------------------------
 * Dados
 * ------------------------------------------------------------------------------------------------------------------ */

const textoLimpo = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();

/**
 * Campos da novidade (tela ou pasta da Xkey) -> { dados, problemas }. Datas de início e fim obrigatórias: a novidade
 * aparece de DATA_INICIO até DATA_FIM (inclusive) e no dia seguinte já não aparece.
 */
function lerDados(body = {}) {
	const problemas = [];
	const dados = {
		titulo: textoLimpo(body.titulo).replace(/\s+/g, ' '),
		descricao: textoLimpo(body.descricao),
		link_wiki: String(body.link_wiki ?? '').trim(),
		modulo: body.modulo === undefined || body.modulo === null || body.modulo === '' ? 0 : Number(body.modulo),
		data_inicio: dataValida(body.data_inicio),
		data_fim: dataValida(body.data_fim),
		ativo: body.ativo === 'N' || body.ativo === false ? 'N' : 'S',
	};
	if (!dados.titulo) problemas.push('Informe o título da novidade.');
	else if (dados.titulo.length > MAX_TITULO) problemas.push(`O título deve ter até ${MAX_TITULO} caracteres.`);
	if (!dados.descricao) problemas.push('Descreva a novidade (o que é e como usar).');
	else if (dados.descricao.length > MAX_DESCRICAO) problemas.push(`A descrição deve ter até ${MAX_DESCRICAO} caracteres.`);
	if (dados.link_wiki) {
		if (dados.link_wiki.length > MAX_LINK) problemas.push(`O link da wiki deve ter até ${MAX_LINK} caracteres.`);
		else if (!/^https?:\/\/[^\s<>"']+$/i.test(dados.link_wiki)) problemas.push('O link da wiki deve começar com https:// (ou http://).');
	}
	if (!Number.isInteger(dados.modulo) || dados.modulo < 0 || dados.modulo > 9999) problemas.push('Módulo inválido.');
	if (!dados.data_inicio) problemas.push('Informe a data de início (quando a novidade começa a aparecer).');
	if (!dados.data_fim) problemas.push('Informe a data de fim (último dia em que a novidade aparece).');
	if (dados.data_inicio && dados.data_fim && dados.data_fim < dados.data_inicio) problemas.push('A data de fim deve ser igual ou posterior à data de início.');
	return { dados, problemas };
}

/* ------------------------------------------------------------------------------------------------------------------
 * Novidades da Xkey (pasta novidades/ do repositório)
 * ------------------------------------------------------------------------------------------------------------------ */

/**
 * Lê as novidades da pasta: { itens: [{ chave, versao, dados, imagens }], erros: [] }. Novidade com problema fica de
 * fora (o teste test/geral/novidade_catalogo.test.js reprova a entrega nesse caso).
 */
function lerCatalogo(pasta = PASTA_CATALOGO) {
	const itens = [];
	const erros = [];
	let entradas = [];
	try { entradas = fs.readdirSync(pasta, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (e) { return { itens, erros }; }
	for (const chave of entradas) {
		const dir = path.join(pasta, chave);
		const problema = (msg) => erros.push(`novidades/${chave}: ${msg}`);
		if (!CHAVE_CATALOGO.test(chave) || chave.length > 100) { problema('nome da pasta fora do padrão AAAA-MM-DD-assunto (minúsculas, números e hífens, até 100 caracteres).'); continue; }
		let bruto;
		let json;
		try {
			bruto = fs.readFileSync(path.join(dir, 'novidade.json'));
			json = JSON.parse(bruto.toString('utf8').replace(/^﻿/, ''));
		} catch (e) { problema(`novidade.json ausente ou inválido (${e.message}).`); continue; }
		const { dados, problemas } = lerDados({ ...json, ativo: 'S' });
		const arquivos = Array.isArray(json.imagens) ? json.imagens : [];
		if (arquivos.length < MIN_IMAGENS || arquivos.length > MAX_IMAGENS) problemas.push(`informe de ${MIN_IMAGENS} a ${MAX_IMAGENS} prints em "imagens".`);
		const hash = crypto.createHash('md5').update(bruto);
		const imagens = [];
		arquivos.slice(0, MAX_IMAGENS).forEach((arquivo, i) => {
			const nome = String(arquivo || '');
			if (!/^[\w.-]+$/.test(nome) || nome.startsWith('.')) { problemas.push(`print "${nome}" com nome inválido.`); return; }
			let conteudo;
			try { conteudo = fs.readFileSync(path.join(dir, nome)); } catch (e) { problemas.push(`print "${nome}" não encontrado na pasta.`); return; }
			const lido = imagemDoBuffer(conteudo, nome, i + 1);
			if (lido.problema) { problemas.push(lido.problema); return; }
			hash.update(conteudo);
			imagens.push(lido.imagem);
		});
		if (problemas.length) { problemas.forEach(problema); continue; }
		itens.push({ chave, versao: hash.digest('hex'), dados, imagens });
	}
	return { itens, erros };
}

// A pasta só muda com o deploy da API: lida uma vez por processo
let catalogoLido = null;
function catalogo() {
	if (!catalogoLido) {
		catalogoLido = lerCatalogo();
		catalogoLido.erros.forEach((e) => console.error(`Novidades da MaestriaTech: ${e}`));
	}
	return catalogoLido;
}

/* ------------------------------------------------------------------------------------------------------------------
 * Estrutura (a mesma do scripts_banco/script_novidades.sql: mantenha os dois iguais)
 * ------------------------------------------------------------------------------------------------------------------ */

const DDL = () => [
	`CREATE TABLE IF NOT EXISTS novidade (
		ID INT(11) NOT NULL AUTO_INCREMENT,
		ORIGEM CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = cadastrada na tela Novidades, X = MaestriaTech (pasta novidades da API)',
		CHAVE VARCHAR(100) NULL DEFAULT NULL COMMENT 'Pasta da novidade da MaestriaTech (ORIGEM X)',
		VERSAO_CATALOGO CHAR(32) NOT NULL DEFAULT '' COMMENT 'MD5 dos arquivos da novidade da MaestriaTech (regravada quando muda)',
		TITULO VARCHAR(120) NOT NULL,
		DESCRICAO TEXT NOT NULL,
		LINK_WIKI VARCHAR(255) NOT NULL DEFAULT '',
		MODULO INT(11) NOT NULL DEFAULT 0 COMMENT 'Modulo do menu do MaestriaTech (0 = todos)',
		DATA_INICIO DATE NOT NULL COMMENT 'Primeiro dia em que aparece',
		DATA_FIM DATE NOT NULL COMMENT 'Ultimo dia em que aparece',
		ATIVO CHAR(1) NOT NULL DEFAULT 'S',
		CRIADO_POR INT(10) NOT NULL DEFAULT 0,
		CRIADO_EM DATETIME NULL DEFAULT NULL,
		ALTERADO_POR INT(10) NOT NULL DEFAULT 0,
		ALTERADO_EM DATETIME NULL DEFAULT NULL,
		PRIMARY KEY (ID),
		UNIQUE KEY UNQ_NOVIDADE_CHAVE (CHAVE),
		KEY IDX_NOVIDADE_PERIODO (DATA_INICIO, DATA_FIM),
		KEY IDX_NOVIDADE_MODULO (MODULO)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='MaestriaTech: novidades mostradas ao entrar no modulo'`,
	`CREATE TABLE IF NOT EXISTS novidade_imagem (
		ID INT(11) NOT NULL AUTO_INCREMENT,
		NOVIDADE_ID INT(11) NOT NULL,
		ORDEM TINYINT(4) NOT NULL DEFAULT 1,
		NOME VARCHAR(150) NOT NULL DEFAULT '',
		TIPO VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'image/png, image/jpeg, image/webp ou image/gif',
		TAMANHO INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
		CONTEUDO MEDIUMBLOB NOT NULL COMMENT 'Print (ate 2 MB, conferido pela API)',
		PRIMARY KEY (ID),
		KEY IDX_NOVIDADE_IMAGEM (NOVIDADE_ID, ORDEM),
		CONSTRAINT FK_NOVIDADE_IMAGEM FOREIGN KEY (NOVIDADE_ID) REFERENCES novidade (ID) ON DELETE CASCADE
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='MaestriaTech: prints das novidades (1 a 3)'`,
	`CREATE TABLE IF NOT EXISTS novidade_visualizacao (
		NOVIDADE_ID INT(11) NOT NULL,
		USUARIO_ID INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
		VISTO_EM DATETIME NOT NULL,
		PRIMARY KEY (USUARIO_ID, NOVIDADE_ID),
		KEY IDX_NOVIDADE_VISUALIZACAO (NOVIDADE_ID),
		CONSTRAINT FK_NOVIDADE_VISUALIZACAO FOREIGN KEY (NOVIDADE_ID) REFERENCES novidade (ID) ON DELETE CASCADE
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='MaestriaTech: quem ja viu cada novidade'`,
];

const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });

/** Copia para o banco as novidades da pasta que mudaram e inativa as que saíram dela. */
async function sincronizarCatalogo(itens = catalogo().itens) {
	const existentes = await consultar(`SELECT ID id, CHAVE chave, VERSAO_CATALOGO versao, ATIVO ativo FROM novidade WHERE ORIGEM = 'X'`);
	const porChave = new Map(existentes.map((e) => [e.chave, e]));
	for (const item of itens) {
		const atual = porChave.get(item.chave);
		if (atual && atual.versao === item.versao && atual.ativo === 'S') continue;
		const { dados } = item;
		const campos = {
			titulo: dados.titulo, descricao: dados.descricao, link: dados.link_wiki, modulo: dados.modulo,
			inicio: dados.data_inicio, fim: dados.data_fim, versao: item.versao, chave: item.chave, agora: agora().dataHora,
		};
		try {
			await publico.transaction(async (transaction) => {
				let id = atual && atual.id;
				if (id) {
					await executar(`UPDATE novidade SET TITULO = :titulo, DESCRICAO = :descricao, LINK_WIKI = :link, MODULO = :modulo,
						DATA_INICIO = :inicio, DATA_FIM = :fim, VERSAO_CATALOGO = :versao, ATIVO = 'S', ALTERADO_EM = :agora WHERE ID = :id`, { ...campos, id }, transaction);
					await executar('DELETE FROM novidade_imagem WHERE NOVIDADE_ID = :id', { id }, transaction);
				} else {
					[id] = await publico.query(`INSERT INTO novidade (ORIGEM, CHAVE, VERSAO_CATALOGO, TITULO, DESCRICAO, LINK_WIKI, MODULO, DATA_INICIO, DATA_FIM, ATIVO, CRIADO_EM)
						VALUES ('X', :chave, :versao, :titulo, :descricao, :link, :modulo, :inicio, :fim, 'S', :agora)`, { replacements: campos, type: QueryTypes.INSERT, transaction });
				}
				await inserirImagens(id, item.imagens, 1, transaction);
			});
		} catch (erro) {
			// Outra requisição gravou a mesma novidade ao mesmo tempo: a próxima sincronização confere
			if (erro && (erro.original || erro).code === 'ER_DUP_ENTRY') continue;
			throw erro;
		}
	}
	const chaves = new Set(itens.map((i) => i.chave));
	const sairam = existentes.filter((e) => !chaves.has(e.chave) && e.ativo === 'S').map((e) => e.id);
	if (sairam.length) await executar(`UPDATE novidade SET ATIVO = 'N' WHERE ORIGEM = 'X' AND ID IN (:ids)`, { ids: sairam });
}

async function inserirImagens(novidadeId, imagens, ordemInicial, transaction) {
	let ordem = ordemInicial;
	for (const img of imagens) {
		await publico.query(`INSERT INTO novidade_imagem (NOVIDADE_ID, ORDEM, NOME, TIPO, TAMANHO, CONTEUDO) VALUES (:id, :ordem, :nome, :tipo, :tamanho, :conteudo)`,
			{ replacements: { id: novidadeId, ordem, nome: img.nome, tipo: img.tipo, tamanho: img.tamanho, conteudo: img.conteudo }, type: QueryTypes.INSERT, transaction });
		ordem += 1;
	}
}

/*
 * Pronto para uso nesta empresa: tabelas criadas e pasta da Xkey copiada. Feito uma vez por empresa e processo; se
 * falhar (ex.: usuário do banco sem permissão de CREATE e base ainda sem o script), tenta de novo na próxima consulta.
 */
const estado = bancoEmpresa.porEmpresa(() => ({ pronto: null }));
function pronto() {
	const e = estado();
	if (!e.pronto) {
		e.pronto = (async () => {
			for (const sql of DDL()) await executar(sql);
			await sincronizarCatalogo();
		})().catch((erro) => {
			e.pronto = null;
			throw erro;
		});
	}
	return e.pronto;
}

/* ------------------------------------------------------------------------------------------------------------------
 * Consultas e gravações
 * ------------------------------------------------------------------------------------------------------------------ */

/** Situação do período no dia `dia` ('AAAA-MM-DD' já validado), em SQL sobre o apelido `n`. */
const sqlSituacao = (dia) => `CASE WHEN n.ATIVO = 'N' THEN 'I' WHEN n.DATA_INICIO > '${dia}' THEN 'F' WHEN n.DATA_FIM < '${dia}' THEN 'E' ELSE 'V' END`;

const COLUNAS_LISTA = (dia) => `n.ID codigo, n.TITULO titulo, n.MODULO modulo, n.ORIGEM origem, n.LINK_WIKI link_wiki, n.ATIVO ativo,
	DATE_FORMAT(n.DATA_INICIO, '%Y-%m-%d') data_inicio, DATE_FORMAT(n.DATA_FIM, '%Y-%m-%d') data_fim,
	${sqlSituacao(dia)} situacao,
	(SELECT COUNT(*) FROM novidade_imagem i WHERE i.NOVIDADE_ID = n.ID) qtd_imagens,
	(SELECT COUNT(*) FROM novidade_visualizacao v WHERE v.NOVIDADE_ID = n.ID) qtd_vistos`;

const completar = (r) => ({
	...r,
	modulo: Number(r.modulo) || 0,
	modulo_nome: nomeModulo(r.modulo),
	origem_nome: ORIGENS[r.origem] || r.origem,
	situacao_nome: SITUACOES[r.situacao] || r.situacao,
	qtd_imagens: Number(r.qtd_imagens) || 0,
	qtd_vistos: Number(r.qtd_vistos) || 0,
});

async function imagensDe(ids, transaction) {
	if (!ids.length) return new Map();
	const linhas = await consultar(`SELECT ID id, NOVIDADE_ID novidade, ORDEM ordem, NOME nome, TIPO tipo, TAMANHO tamanho
		FROM novidade_imagem WHERE NOVIDADE_ID IN (:ids) ORDER BY NOVIDADE_ID, ORDEM, ID`, { ids }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		if (!mapa.has(l.novidade)) mapa.set(l.novidade, []);
		mapa.get(l.novidade).push({ id: l.id, ordem: Number(l.ordem), nome: l.nome, tipo: l.tipo, tamanho: Number(l.tamanho) || 0 });
	}
	return mapa;
}

/**
 * Listagem. `where` = condições SQL já montadas (com valores escapados) sobre o apelido `n`; `ordem` = expressão SQL
 * já validada; `extras` = [[sql, apelido]] das colunas escolhidas na grid.
 */
async function listar({ where = [], ordem = 'n.DATA_INICIO DESC', extras = [], offset = 0, limit = 100, somenteTotal = false } = {}) {
	await pronto();
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM novidade n ${condicao}`);
	if (somenteTotal) return { total: Number(total) || 0 };
	const colunasExtras = extras.map(([sql, apelido]) => `, ${sql} \`${apelido}\``).join('');
	const pagina = limit > 0 ? ` LIMIT ${Math.max(0, offset | 0)}, ${limit | 0}` : '';
	const linhas = await consultar(`SELECT ${COLUNAS_LISTA(hoje())}${colunasExtras} FROM novidade n ${condicao} ORDER BY ${ordem}, n.ID DESC${pagina}`);
	return { total: Number(total) || 0, data: linhas.map(completar) };
}

/** Uma novidade com os prints (sem o binário) ou null. */
async function detalhar(codigo, transaction) {
	await pronto();
	const [r] = await consultar(`SELECT ${COLUNAS_LISTA(hoje())}, n.DESCRICAO descricao, n.CHAVE chave,
		n.CRIADO_POR criado_por, DATE_FORMAT(n.CRIADO_EM, '%Y-%m-%d %H:%i') criado_em, n.ALTERADO_POR alterado_por, DATE_FORMAT(n.ALTERADO_EM, '%Y-%m-%d %H:%i') alterado_em,
		(SELECT TRIM(c.NOME) FROM cad_vend c WHERE c.CODIGO = n.CRIADO_POR AND n.CRIADO_POR > 0) criado_por_nome,
		(SELECT TRIM(c.NOME) FROM cad_vend c WHERE c.CODIGO = n.ALTERADO_POR AND n.ALTERADO_POR > 0) alterado_por_nome
		FROM novidade n WHERE n.ID = :codigo`, { codigo }, transaction);
	if (!r) return null;
	return { ...completar(r), imagens: (await imagensDe([r.codigo], transaction)).get(r.codigo) || [] };
}

async function exigir(codigo, transaction) {
	const n = await detalhar(codigo, transaction);
	if (!n) throw new ErroNovidade('nao_encontrado', `Novidade ${codigo} não encontrada.`);
	return n;
}

const somenteLeitura = (n) => new ErroNovidade('somente_leitura', `A novidade ${n.codigo} (${n.titulo}) é da MaestriaTech e vale para todas as empresas: só pode ser consultada aqui.`);

/** Inclui (codigo vazio) ou altera. body = campos + imagens [{ id } | { nome, conteudo }]. Devolve a novidade gravada. */
async function gravar(body, { codigo = 0, usuario = 0 } = {}) {
	await pronto();
	const atual = codigo ? await exigir(codigo) : null;
	if (atual && atual.origem === 'X') throw somenteLeitura(atual);
	const { dados, problemas } = lerDados(body);
	const { imagens, problemas: problemasImagens } = lerImagens(body.imagens, atual ? atual.imagens.map((i) => i.id) : []);
	const todos = [...problemas, ...problemasImagens];
	if (todos.length) throw new ErroNovidade('invalido', todos.join(' '), { erros: todos });

	const valores = {
		titulo: dados.titulo, descricao: dados.descricao, link: dados.link_wiki, modulo: dados.modulo,
		inicio: dados.data_inicio, fim: dados.data_fim, ativo: dados.ativo, usuario: Number(usuario) || 0, agora: agora().dataHora,
	};
	const id = await publico.transaction(async (transaction) => {
		let novo = codigo;
		if (codigo) {
			await executar(`UPDATE novidade SET TITULO = :titulo, DESCRICAO = :descricao, LINK_WIKI = :link, MODULO = :modulo, DATA_INICIO = :inicio,
				DATA_FIM = :fim, ATIVO = :ativo, ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE ID = :codigo AND ORIGEM = 'M'`, { ...valores, codigo }, transaction);
			const mantidas = imagens.filter((i) => i.id).map((i) => i.id);
			await executar(`DELETE FROM novidade_imagem WHERE NOVIDADE_ID = :codigo${mantidas.length ? ' AND ID NOT IN (:mantidas)' : ''}`, { codigo, mantidas }, transaction);
		} else {
			[novo] = await publico.query(`INSERT INTO novidade (ORIGEM, TITULO, DESCRICAO, LINK_WIKI, MODULO, DATA_INICIO, DATA_FIM, ATIVO, CRIADO_POR, CRIADO_EM)
				VALUES ('M', :titulo, :descricao, :link, :modulo, :inicio, :fim, :ativo, :usuario, :agora)`, { replacements: valores, type: QueryTypes.INSERT, transaction });
		}
		// Ordem de exibição = ordem da lista do formulário (os mantidos são renumerados, os novos inseridos na posição)
		let ordem = 1;
		for (const img of imagens) {
			if (img.id) await executar('UPDATE novidade_imagem SET ORDEM = :ordem WHERE ID = :id AND NOVIDADE_ID = :novidade', { ordem, id: img.id, novidade: novo }, transaction);
			else await inserirImagens(novo, [img], ordem, transaction);
			ordem += 1;
		}
		return novo;
	});
	return { antes: atual, depois: await detalhar(id) };
}

/** Exclui as novidades (tudo ou nada: as da Xkey não podem ser excluídas). Devolve as excluídas (para o log). */
async function excluir(codigos) {
	await pronto();
	const lista = [];
	for (const c of codigos) {
		const n = await detalhar(c);
		if (n) lista.push(n);
	}
	if (!lista.length) throw new ErroNovidade('nao_encontrado', 'Novidade(s) não encontrada(s).');
	const xkey = lista.filter((n) => n.origem === 'X');
	if (xkey.length) {
		throw new ErroNovidade('somente_leitura', `Nenhuma novidade foi excluída: ${xkey.map((n) => `${n.codigo} - ${n.titulo}`).join('; ')} ${xkey.length === 1 ? 'é da MaestriaTech e vale' : 'são da MaestriaTech e valem'} para todas as empresas. Desmarque e exclua as demais.`);
	}
	const ids = lista.map((n) => n.codigo);
	await publico.transaction(async (transaction) => {
		await executar('DELETE FROM novidade_visualizacao WHERE NOVIDADE_ID IN (:ids)', { ids }, transaction);
		await executar('DELETE FROM novidade_imagem WHERE NOVIDADE_ID IN (:ids)', { ids }, transaction);
		await executar(`DELETE FROM novidade WHERE ORIGEM = 'M' AND ID IN (:ids)`, { ids }, transaction);
	});
	return lista;
}

/**
 * Novidades que o usuário ainda não viu no módulo em que entrou (e as de todos os módulos), no ar hoje:
 * DATA_INICIO <= hoje <= DATA_FIM. As mais recentes primeiro, com os prints (sem o binário).
 */
async function pendentes(usuario, modulo) {
	await pronto();
	const linhas = await consultar(`SELECT n.ID codigo, n.TITULO titulo, n.DESCRICAO descricao, n.LINK_WIKI link_wiki, n.MODULO modulo, n.ORIGEM origem,
		DATE_FORMAT(n.DATA_INICIO, '%Y-%m-%d') data_inicio, DATE_FORMAT(n.DATA_FIM, '%Y-%m-%d') data_fim
		FROM novidade n
		WHERE n.ATIVO = 'S' AND n.DATA_INICIO <= :hoje AND n.DATA_FIM >= :hoje AND n.MODULO IN (0, :modulo)
		  AND NOT EXISTS (SELECT 1 FROM novidade_visualizacao v WHERE v.NOVIDADE_ID = n.ID AND v.USUARIO_ID = :usuario)
		ORDER BY n.DATA_INICIO DESC, n.ID DESC LIMIT ${MAX_PENDENTES}`, { hoje: hoje(), modulo: Number(modulo) || 0, usuario: Number(usuario) || 0 });
	const imagens = await imagensDe(linhas.map((l) => l.codigo));
	return linhas.map((l) => ({ ...l, modulo: Number(l.modulo) || 0, modulo_nome: nomeModulo(l.modulo), imagens: imagens.get(l.codigo) || [] }));
}

/** Marca as novidades como vistas pelo usuário (as que não existem são ignoradas). Devolve quantas foram marcadas. */
async function marcarVistas(usuario, codigos) {
	const ids = [...new Set((codigos || []).map(Number).filter((c) => Number.isInteger(c) && c > 0))].slice(0, 100);
	const u = Number(usuario) || 0;
	if (!ids.length || !u) return 0;
	await pronto();
	const [resultado] = await executar(`INSERT IGNORE INTO novidade_visualizacao (NOVIDADE_ID, USUARIO_ID, VISTO_EM)
		SELECT n.ID, :usuario, :agora FROM novidade n WHERE n.ID IN (:ids)`, { usuario: u, agora: agora().dataHora, ids });
	return Number(resultado && resultado.affectedRows) || 0;
}

/** O print (binário) de uma novidade, ou null. */
async function imagem(novidadeId, imagemId) {
	await pronto();
	const [r] = await consultar('SELECT NOME nome, TIPO tipo, CONTEUDO conteudo FROM novidade_imagem WHERE ID = :imagem AND NOVIDADE_ID = :novidade',
		{ imagem: Number(imagemId) || 0, novidade: Number(novidadeId) || 0 });
	if (!r || !r.conteudo) return null;
	const conteudo = Buffer.isBuffer(r.conteudo) ? r.conteudo : Buffer.from(r.conteudo);
	return { nome: r.nome, tipo: tipoImagem(conteudo) || r.tipo || 'application/octet-stream', conteudo };
}

/** Campos da novidade para o histórico (auditoria): textos da tela, nunca o binário dos prints. */
function paraLog(n) {
	if (!n) return null;
	return {
		titulo: n.titulo,
		descricao: n.descricao,
		link_wiki: n.link_wiki,
		modulo: nomeModulo(n.modulo),
		data_inicio: dataBr(n.data_inicio),
		data_fim: dataBr(n.data_fim),
		ativo: n.ativo === 'N' ? 'Inativa' : 'Ativa',
		imagens: (n.imagens || []).map((i) => `${i.nome} (${tamanhoTexto(i.tamanho)})`).join(', '),
	};
}

module.exports = {
	PASTA_CATALOGO, MIN_IMAGENS, MAX_IMAGENS, MAX_IMAGEM, MODULOS, ORIGENS, SITUACOES, FORMATOS, STATUS_DO_ERRO, ErroNovidade,
	nomeModulo, dataValida, dataBr, hoje, tipoImagem, lerImagens, lerDados, lerCatalogo, catalogo, sincronizarCatalogo, pronto,
	sqlSituacao, listar, detalhar, gravar, excluir, pendentes, marcarVistas, imagem, paraLog, DDL,
};

// Na primeira abertura de cada empresa: cria as tabelas que faltam e copia as novidades da Xkey
require('../../databases/fachada').aoAbrirEmpresa(() => { pronto().catch((erro) => console.error('Novidades: não foi possível preparar as tabelas:', erro.message || erro)); });
