const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/tabela_anp_filtros');

/*
 * Tributações > Tabela ANP (códigos de produto da Agência Nacional do Petróleo, para combustíveis na NF-e/NFC-e;
 * SAX desktop: _Shared/u_consultaTabelaANP.pas e u_cadastroTabelaANP.pas): regras do cadastro, sem HTTP.
 *   - código ANP obrigatório, de 1 a 9 dígitos, sem repetir (o desktop conferia e gravava o campo errado: todo item
 *     novo saía com código 0);
 *   - descrição obrigatória, até 255 caracteres; "indicar origem do combustível" S/N (padrão S, como a coluna);
 *   - os produtos guardam o código ANP (cad_prod.CODIGO_ANP): o código só pode ser trocado enquanto nenhum produto o usa,
 *     e o item não é excluído se algum produto usa o código e não sobra outra linha com o mesmo código
 *     (bancos com a carga da tabela duplicada podem apagar as duplicatas);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroTabelaAnp com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 255;
const MAIOR_CODIGO = 999999999;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroTabelaAnp extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem a tabela ANP. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = { id: 'a.ID', codigo_anp: 'a.CODIGO_ANP', descricao: 'a.DESCRICAO' };
const PRODUTOS = filtros.PRODUTOS;

const idReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (id) => helper.verificarCodificarPk(Number(id));
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabela === undefined) cache.tabela = (await consultar("SHOW TABLES LIKE 'cad_anp'")).length > 0;
	if (!cache.tabela) throw new ErroTabelaAnp('sem_tabela', SEM_TABELA);
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const textoCodigo = String(corpo.codigo_anp ?? '').trim();
	const codigo = /^\d{1,9}$/.test(textoCodigo) ? Number(textoCodigo) : NaN;
	if (!textoCodigo) problemas.push('Informe o código ANP.');
	else if (!(codigo >= 1 && codigo <= MAIOR_CODIGO)) problemas.push('Código ANP inválido: use só números, de 1 a 9 dígitos.');

	const descricao = String(corpo.descricao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);

	const indicador = String(corpo.indicador_origem_combustivel ?? '').trim().toUpperCase() || 'S';
	if (!['S', 'N'].includes(indicador)) problemas.push(`Indicar origem do combustível inválido: "${indicador}".`);

	return { dados: { codigo_anp: Number.isFinite(codigo) ? codigo : 0, descricao, indicador_origem_combustivel: indicador }, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroTabelaAnp('invalido') com a lista completa. */
async function validar(corpo, atual = null) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.codigo_anp && !problemas.length) {
		const [repetido] = await consultar('SELECT ID id FROM cad_anp WHERE CODIGO_ANP = :codigo AND ID <> :id LIMIT 1', { codigo: dados.codigo_anp, id: atual ? idReal(atual.id) : 0 });
		if (repetido) problemas.push(`O código ANP ${dados.codigo_anp} já está cadastrado (item ${codificar(repetido.id)}).`);
		if (atual && Number(atual.codigo_anp) !== dados.codigo_anp && atual.produtos > 0 && atual.mesmo_codigo === 0) {
			problemas.push(`O código ANP ${atual.codigo_anp} está em ${atual.produtos.toLocaleString('pt-BR')} produto(s): troque o código nesses produtos antes de alterá-lo aqui.`);
		}
	}
	if (problemas.length) throw new ErroTabelaAnp('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/**
 * Item no formato da tela e do log: id codificado, produtos que usam o código e quantas outras linhas têm o mesmo
 * código (carga duplicada).
 */
async function ler(id) {
	await estrutura();
	const [linha] = await consultar(`SELECT a.ID id, a.CODIGO_ANP codigo_anp, IFNULL(a.DESCRICAO, '') descricao,
		IFNULL(a.INDICADOR_ORIGEM_COMBUSTIVEL, 'S') indicador_origem_combustivel, ${PRODUTOS} produtos,
		(SELECT COUNT(*) FROM cad_anp o WHERE o.CODIGO_ANP = a.CODIGO_ANP AND o.ID <> a.ID) mesmo_codigo
		FROM cad_anp a WHERE a.ID = :id`, { id });
	return linha ? { ...linha, id: codificar(linha.id), codigo_anp: Number(linha.codigo_anp), produtos: Number(linha.produtos) || 0, mesmo_codigo: Number(linha.mesmo_codigo) || 0 } : null;
}

async function lerOuFalhar(id) {
	const item = await ler(id);
	if (!item) throw new ErroTabelaAnp('nao_encontrado', `Item ${codificar(id)} da tabela ANP não encontrado.`);
	return item;
}

/** Listagem: busca (palavras da descrição ou início do código ANP), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	await estrutura();
	const where = ['1 = 1'];
	const valores = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `a.DESCRICAO LIKE :p${i}`; }).join(' AND ')})`];
		if (palavras.length === 1 && /^\d{1,9}$/.test(palavras[0])) {
			valores.codigo = `${palavras[0]}%`;
			busca.push('CAST(a.CODIGO_ANP AS CHAR) LIKE :codigo');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroTabelaAnp('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM cad_anp a WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT a.ID id, a.CODIGO_ANP codigo_anp, IFNULL(a.DESCRICAO, '') descricao, IFNULL(a.INDICADOR_ORIGEM_COMBUSTIVEL, 'S') indicador_origem_combustivel
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM cad_anp a WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, id: codificar(l.id), codigo_anp: Number(l.codigo_anp) })) };
}

function ordenacao(ordemPedida, extras) {
	const padrao = 'a.DESCRICAO, a.CODIGO_ANP, a.ID';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, a.ID`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão (descrição, como o desktop) */ }
	return padrao;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [id] = await publico.query('INSERT INTO cad_anp (CODIGO_ANP, DESCRICAO, INDICADOR_ORIGEM_COMBUSTIVEL) VALUES (:codigo_anp, :descricao, :indicador_origem_combustivel)',
		{ replacements: dados });
	return ler(id);
}

/** Devolve { antes, depois } para o log. */
async function alterar(idTela, corpo) {
	const id = idReal(idTela);
	const antes = await lerOuFalhar(id);
	const dados = await validar(corpo, antes);
	await publico.query('UPDATE cad_anp SET CODIGO_ANP = :codigo_anp, DESCRICAO = :descricao, INDICADOR_ORIGEM_COMBUSTIVEL = :indicador_origem_combustivel WHERE ID = :id',
		{ replacements: { ...dados, id } });
	return { antes, depois: await ler(id) };
}

/**
 * Exclui os itens informados, tudo ou nada: se algum não existir, ou se um código usado em produtos ficaria sem
 * nenhuma linha na tabela, nenhum é excluído. Devolve os itens excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const lista = [...new Set(String(ids).split(',').map(idReal).filter((c) => c > 0))];
	if (!lista.length) throw new ErroTabelaAnp('invalido', 'Informe os itens da tabela ANP a excluir.');

	const registros = (await Promise.all(lista.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => idReal(r.id)));
	const faltando = lista.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroTabelaAnp('nao_encontrado', `Item(ns) da tabela ANP não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	// Para cada código em produtos: quantas linhas com ele sobram depois da exclusão
	const usados = [...new Set(registros.filter((r) => r.produtos > 0).map((r) => r.codigo_anp))];
	const sobram = usados.length ? await consultar('SELECT CODIGO_ANP codigo, COUNT(*) qtd FROM cad_anp WHERE CODIGO_ANP IN (:codigos) AND ID NOT IN (:ids) GROUP BY CODIGO_ANP',
		{ codigos: usados, ids: lista }) : [];
	const restantes = new Map(sobram.map((l) => [Number(l.codigo), Number(l.qtd)]));
	const bloqueados = registros.filter((r) => r.produtos > 0 && !restantes.get(r.codigo_anp))
		.map((r) => ({ id: r.id, codigo_anp: r.codigo_anp, descricao: r.descricao, usos: [`${r.produtos.toLocaleString('pt-BR')} produto(s)`] }));
	if (bloqueados.length) {
		const texto = bloqueados.map((b) => `${b.codigo_anp} - ${b.descricao}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroTabelaAnp('em_uso', `Nenhum item da tabela ANP foi excluído. Em uso: ${texto}. Troque o código ANP nesses produtos antes de excluir.`, { bloqueados });
	}

	await publico.query('DELETE FROM cad_anp WHERE ID IN (:ids)', { replacements: { ids: lista } });
	return registros;
}

module.exports = { ErroTabelaAnp, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir };
