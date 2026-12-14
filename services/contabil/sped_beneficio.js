const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/sped_beneficio_filtros');

/*
 * Contábil e Escrita > SPED > Indicador de benefício: regras do cadastro, sem HTTP. Tabela principal.sped_ajuste_beneficio
 * (etapa 0, scripts_banco/script_sped_ajuste_beneficio.sql; chave COD_AJ), lida pelo motor do SPED (services/sped_fiscal/
 * espelho.js lerBeneficios) e pelo Gerar SPED Fiscal do desktop: o IND_BENEFICIO de cada código de ajuste vai no C197,
 * D197, E111, E220 e 1921 a partir do leiaute 021 (01/01/2027; NT 2026.001, Guia Prático 3.2.4). Código sem registro vai
 * como 0. A tabela vale para todas as empresas (o código traz a UF) e não tem tela no desktop.
 *   - código: 8 caracteres (ajuste da apuração: E111, E220, 1921) ou 10 (ajuste do documento: C197, D197), letras e
 *     algarismos, começando pela sigla de uma UF; gravado em maiúsculas (código padronizado das tabelas 5.1.1 e 5.3);
 *   - indicador 0, 1, 2, 3 ou 9; descrição opcional (até 255 caracteres);
 *   - um registro por código (409 com o código repetido).
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const { SQL, INDICADORES, TIPOS } = filtros;
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const TAMANHO_DESCRICAO = 255;
const CP1252_EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const foraDoLatin1 = (valor) => [...new Set([...String(valor)].filter((c) => c.codePointAt(0) > 255 && !CP1252_EXTRAS.includes(c)))];

/** Regra não atendida. tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'repetido' (409). */
class ErroBeneficio extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

// Tabela já conferida nesta empresa (cache por empresa)
const conferida = bancoEmpresa.porEmpresa(() => ({ ok: false }));
/** A tabela é da etapa 0 (versão 4.4.0.9 do desktop): sem ela, a tela explica o que falta em vez de dar erro 500. */
async function conferirTabela() {
	if (conferida().ok) return;
	const [t] = await consultar("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sped_ajuste_beneficio'");
	if (!Number(t && t.n)) throw new ErroBeneficio('sem_tabela', 'O cadastro do indicador de benefício ainda não foi criado nesta base: atualize o banco (versão 4.4.0.9 do MaestriaTech) e tente de novo.');
	conferida().ok = true;
}

const SELECT_BASE = () => `TRIM(b.COD_AJ) cod_aj, b.IND_BENEFICIO indicador, b.DESCRICAO descricao,
	IF(b.DATA_ALTERACAO > '1900-01-01', DATE_FORMAT(b.DATA_ALTERACAO, '%Y-%m-%d %H:%i:%s'), NULL) data_alteracao,
	b.LIG_ID_USUARIO usuario_codigo, ${SQL.USUARIO()} usuario`;
const FROM = 'sped_ajuste_beneficio b';

const ORDENACOES = {
	cod_aj: ['b.COD_AJ'], indicador: ['b.IND_BENEFICIO'], tipo: [SQL.TIPO], uf: [SQL.UF], descricao: ['b.DESCRICAO'],
	data_alteracao: ['b.DATA_ALTERACAO'], usuario: ['b.LIG_ID_USUARIO'],
};

function formatar(l) {
	const codigo = String(l.cod_aj || '').trim();
	const tipo = codigo.length === 10 ? 'D' : 'A';
	const indicador = String(l.indicador ?? '').trim();
	return {
		codigo,
		cod_aj: codigo,
		uf: codigo.slice(0, 2),
		tipo,
		tipo_nome: TIPOS[tipo],
		indicador,
		indicador_nome: INDICADORES[indicador] ? `${indicador} - ${INDICADORES[indicador]}` : indicador,
		descricao: l.descricao || '',
		data_alteracao: l.data_alteracao || null,
		usuario: l.usuario || '',
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Código do ajuste em maiúsculas, sem espaços. */
const normalizarCodigo = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase();

/** Lê e limpa o que veio da tela; devolve os dados e os problemas. */
function lerDados(corpo) {
	const c = corpo || {};
	const problemas = [];
	const codigo = normalizarCodigo(c.cod_aj ?? c.codigo);
	const indicador = String(c.indicador ?? c.ind_beneficio ?? '').trim();
	const descricao = String(c.descricao ?? '').replace(/\s+/g, ' ').trim();
	if (!codigo) problemas.push('Informe o código do ajuste.');
	else if (![8, 10].includes(codigo.length) || !/^[A-Z0-9]+$/.test(codigo)) {
		problemas.push(`Código do ajuste ${codigo} inválido: use 8 caracteres (ajuste da apuração, E111) ou 10 (ajuste do documento, C197), só letras e algarismos.`);
	} else if (!UFS.includes(codigo.slice(0, 2))) problemas.push(`O código do ajuste ${codigo} precisa começar pela sigla de uma UF (ex.: PR).`);
	if (indicador === '') problemas.push('Informe o indicador de benefício.');
	else if (!INDICADORES[indicador]) problemas.push(`Indicador ${indicador} inválido: use 0, 1, 2, 3 ou 9.`);
	if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição pode ter até ${TAMANHO_DESCRICAO} caracteres (informados: ${descricao.length}).`);
	const invalidos = foraDoLatin1(descricao);
	if (invalidos.length) problemas.push(`A descrição tem caractere(s) que o banco não aceita: ${invalidos.join(' ')}. Troque por outro(s).`);
	return { dados: { cod_aj: codigo, indicador, descricao }, problemas };
}

async function lerSimples(codigo) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM} WHERE b.COD_AJ = :codigo`, { codigo: normalizarCodigo(codigo) });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const r = await lerSimples(codigo);
	if (!r) throw new ErroBeneficio('nao_encontrado', `Código de ajuste ${normalizarCodigo(codigo)} não encontrado.`);
	return r;
}

/** Valida e devolve os dados, ou lança 422 (lista completa) / 409 (código repetido). */
async function validar(corpo, { codigoAtual = '' } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (problemas.length) throw new ErroBeneficio('invalido', problemas.join(' '), { erros: problemas });
	if (dados.cod_aj !== normalizarCodigo(codigoAtual)) {
		const outro = await lerSimples(dados.cod_aj);
		if (outro) throw new ErroBeneficio('repetido', `O código de ajuste ${dados.cod_aj} já está cadastrado (indicador ${outro.indicador}). Altere o registro que já existe.`, { existente: dados.cod_aj });
	}
	return dados;
}

async function ler(codigo) {
	await conferirTabela();
	return lerOuFalhar(codigo);
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'b.COD_AJ ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/** Listagem: busca (código ou descrição), UF, tipo, indicador, filtro avançado, colunas, ordem e página. */
async function listar(req, q, { permitido }) {
	await conferirTabela();
	const where = ['1 = 1'];
	const repl = {};
	const t = String(q.texto ?? '').replace(/\s+/g, ' ').trim();
	if (t) {
		where.push('(b.COD_AJ LIKE :busca OR b.DESCRICAO LIKE :busca)');
		repl.busca = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	}
	if (UFS.includes(String(q.uf || '').toUpperCase())) {
		where.push(`${SQL.UF} = :uf`);
		repl.uf = String(q.uf).toUpperCase();
	}
	if (TIPOS[String(q.tipo || '').toUpperCase()]) where.push(`${SQL.TIPO} = ${principal.escape(String(q.tipo).toUpperCase())}`);
	if (INDICADORES[String(q.indicador ?? '')] && String(q.indicador) !== '') {
		where.push('b.IND_BENEFICIO = :indicador');
		repl.indicador = String(q.indicador);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroBeneficio('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: Number(total) || 0 };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

const agoraSql = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });

async function incluir(req, corpo) {
	await conferirTabela();
	const dados = await validar(corpo);
	await principal.query(`INSERT INTO sped_ajuste_beneficio (COD_AJ, IND_BENEFICIO, DESCRICAO, DATA_ALTERACAO, LIG_ID_USUARIO)
		VALUES (:codigo, :indicador, :descricao, :agora, :usuario)`, {
		replacements: { codigo: dados.cod_aj, indicador: dados.indicador, descricao: dados.descricao || null, agora: agoraSql(), usuario: Number(req.userId) || null },
		type: QueryTypes.INSERT,
	});
	return lerOuFalhar(dados.cod_aj);
}

/** Altera (inclusive o código, se o novo não existir); devolve { antes, depois }. */
async function alterar(req, id, corpo) {
	await conferirTabela();
	const antes = await lerOuFalhar(id);
	const dados = await validar({ cod_aj: antes.cod_aj, indicador: antes.indicador, descricao: antes.descricao, ...corpo }, { codigoAtual: antes.cod_aj });
	await principal.query(`UPDATE sped_ajuste_beneficio SET COD_AJ = :novo, IND_BENEFICIO = :indicador, DESCRICAO = :descricao,
		DATA_ALTERACAO = :agora, LIG_ID_USUARIO = :usuario WHERE COD_AJ = :codigo`, {
		replacements: { novo: dados.cod_aj, indicador: dados.indicador, descricao: dados.descricao || null, agora: agoraSql(), usuario: Number(req.userId) || null, codigo: antes.cod_aj },
		type: QueryTypes.UPDATE,
	});
	return { antes, depois: await lerOuFalhar(dados.cod_aj) };
}

/** Exclui os códigos informados (separados por vírgula), tudo ou nada (404 se algum não existir). Devolve os excluídos. */
async function excluir(req, ids) {
	await conferirTabela();
	const codigos = [...new Set(String(ids ?? '').split(',').map(normalizarCodigo).filter(Boolean))];
	if (!codigos.length) throw new ErroBeneficio('invalido', 'Informe os códigos a excluir.', { erros: ['Informe os códigos a excluir.'] });
	const registros = (await Promise.all(codigos.map((c) => lerSimples(c)))).filter(Boolean);
	const achados = new Set(registros.map((r) => r.cod_aj));
	const faltando = codigos.filter((c) => !achados.has(c));
	if (faltando.length) throw new ErroBeneficio('nao_encontrado', `Código(s) de ajuste não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);
	await principal.query('DELETE FROM sped_ajuste_beneficio WHERE COD_AJ IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

const descrever = (r) => `${r.cod_aj}${r.descricao ? ` - ${r.descricao}` : ''}`;

module.exports = { ErroBeneficio, UFS, normalizarCodigo, lerDados, validar, ler, listar, incluir, alterar, excluir, descrever };
