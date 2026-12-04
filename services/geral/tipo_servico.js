const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/tipo_servico_filtros');

/*
 * Serviços > Tipos de serviços (SAX desktop: _Shared/TiposServico.pas e CadTipoServico.pas): regras do cadastro, sem HTTP.
 *   - código na LC 116/03 de 1.01 a 99.99, sem repetir; gravado como o desktop, com 5 posições alinhadas à direita
 *     (" 1.01", "14.01"); precisa existir na lista de serviços da LC 116 (lista_servicos), quando o banco a tem;
 *   - descrição obrigatória, até 100 caracteres;
 *   - tipo usado em serviços (cad_serv.TIPO_SERV) não é excluído: a NFS-e usa o código LC do tipo como item da
 *     lista (o desktop zerava o tipo nos serviços e excluía);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroTipoServico com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 100;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroTipoServico extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de tipos de serviços. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = { codigo: 't.CODIGO', cod_lista: 'LPAD(TRIM(t.COD_LISTA), 5, \'0\')', descricao: 't.DESCRICAO' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (codigo) => helper.verificarCodificarPk(Number(codigo));
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

// Estrutura lida uma vez por empresa: a tabela de tipos e a lista da LC 116 (bancos antigos podem não ter)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabela === undefined) {
		cache.tabela = (await consultar("SHOW TABLES LIKE 'tipos_serv'")).length > 0;
		cache.lista = (await consultar("SHOW TABLES LIKE 'lista_servicos'")).length > 0;
	}
	if (!cache.tabela) throw new ErroTipoServico('sem_tabela', SEM_TABELA);
	return cache;
}

/*
 * Código na LC 116: aceita "1.01", "01.01", "14,01" ou "101"; devolve { gravado: " 1.01", lista: "01.01", exibicao: "1.01" }
 * ou null quando o formato ou a faixa (1.01 a 99.99) não servem.
 */
function codigoLista(valor) {
	const texto = String(valor ?? '').trim().replace(',', '.');
	const m = /^(\d{1,2})\.(\d{2})$/.exec(texto) || /^(\d{1,2})(\d{2})$/.exec(texto);
	if (!m) return null;
	const item = Number(m[1]);
	const subitem = m[2];
	if (Number(`${item}${subitem}`) < 101) return null;
	return { gravado: `${item}.${subitem}`.padStart(5, ' '), lista: `${String(item).padStart(2, '0')}.${subitem}`, exibicao: `${item}.${subitem}` };
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const descricao = String(corpo.descricao ?? '').trim();
	const codigo = codigoLista(corpo.cod_lista);
	if (!String(corpo.cod_lista ?? '').trim()) problemas.push('Informe o código na LC 116/03.');
	else if (!codigo) problemas.push('Código na LC 116/03 inválido: use o formato 1.01 a 99.99.');
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	return { dados: { cod_lista: codigo ? codigo.gravado : '', descricao, codigo }, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroTipoServico('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	const banco = await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.codigo) {
		if (banco.lista) {
			const [item] = await consultar('SELECT CODIGO FROM lista_servicos WHERE CODIGO_SERVICO = :lista LIMIT 1', { lista: dados.codigo.lista });
			if (!item) problemas.push(`O código ${dados.codigo.exibicao} não existe na lista de serviços da LC 116/03.`);
		}
		const [repetido] = await consultar('SELECT CODIGO codigo FROM tipos_serv WHERE TRIM(COD_LISTA) = :codigo AND CODIGO <> :atual LIMIT 1',
			{ codigo: dados.codigo.exibicao, atual: codigoAtual || 0 });
		if (repetido) problemas.push(`O código ${dados.codigo.exibicao} já está no tipo de serviço ${codificar(repetido.codigo)}.`);
	}
	if (problemas.length) throw new ErroTipoServico('invalido', problemas.join(' '), { erros: problemas });
	return { cod_lista: dados.cod_lista, descricao: dados.descricao };
}

/** Registro no formato da tela e do log (código codificado, código LC sem espaços, descrição do item na LC). */
async function ler(codigo) {
	const banco = await estrutura();
	const [linha] = await consultar(`SELECT t.CODIGO codigo, TRIM(t.COD_LISTA) cod_lista, IFNULL(t.DESCRICAO, '') descricao,
		${banco.lista ? "IFNULL((SELECT l.DESCRICAO FROM lista_servicos l WHERE l.CODIGO_SERVICO = LPAD(TRIM(t.COD_LISTA), 5, '0') LIMIT 1), '')" : "''"} item_lc,
		(SELECT COUNT(*) FROM cad_serv s WHERE s.TIPO_SERV = t.CODIGO) servicos
		FROM tipos_serv t WHERE t.CODIGO = :codigo`, { codigo });
	return linha ? { ...linha, codigo: codificar(linha.codigo), servicos: Number(linha.servicos) || 0 } : null;
}

async function lerOuFalhar(codigo) {
	const tipo = await ler(codigo);
	if (!tipo) throw new ErroTipoServico('nao_encontrado', `Tipo de serviço ${codigo} não encontrado.`);
	return tipo;
}

/** Listagem: busca (palavras da descrição, código LC ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido }) {
	const banco = await estrutura();
	const where = ['1 = 1'];
	const valores = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `t.DESCRICAO LIKE :p${i}`; }).join(' AND ')})`];
		const codigo = palavras.length === 1 && codigoLista(palavras[0]);
		if (codigo) {
			valores.lc = codigo.exibicao;
			busca.push('TRIM(t.COD_LISTA) = :lc');
		} else if (palavras.length === 1 && /^\d{1,2}\.?$/.test(palavras[0])) {
			valores.lcInicio = `${Number(palavras[0].replace('.', ''))}.%`;
			busca.push('TRIM(t.COD_LISTA) LIKE :lcInicio');
		}
		if (palavras.length === 1 && codigoReal(palavras[0]) && /^\w+$/.test(palavras[0])) {
			valores.codigo = codigoReal(palavras[0]);
			busca.push('t.CODIGO = :codigo');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroTipoServico('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM tipos_serv t WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	if (!banco.lista) catalogo.item_lc = { ...catalogo.item_lc, sql: "''" };
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT t.CODIGO codigo, TRIM(t.COD_LISTA) cod_lista, IFNULL(t.DESCRICAO, '') descricao
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM tipos_serv t WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, codigo: codificar(l.codigo) })) };
}

function ordenacao(ordemPedida, extras) {
	const padrao = `${ORDENACOES.cod_lista}, t.CODIGO`;
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, t.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [codigo] = await publico.query('INSERT INTO tipos_serv (COD_LISTA, DESCRICAO) VALUES (:cod_lista, :descricao)', { replacements: dados });
	return ler(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await publico.query('UPDATE tipos_serv SET COD_LISTA = :cod_lista, DESCRICAO = :descricao, SINCRONIZADO = 0 WHERE CODIGO = :codigo', { replacements: { ...dados, codigo } });
	return { antes, depois: await ler(codigo) };
}

/**
 * Exclui os tipos informados, tudo ou nada: se algum não existir ou estiver em serviços, nenhum é excluído.
 * Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroTipoServico('invalido', 'Informe os tipos de serviços a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroTipoServico('nao_encontrado', `Tipo(s) de serviço não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.servicos > 0)
		.map((r) => ({ codigo: r.codigo, descricao: r.descricao, cod_lista: r.cod_lista, usos: [`${r.servicos.toLocaleString('pt-BR')} serviço(s)`] }));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.cod_lista} - ${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroTipoServico('em_uso', `Nenhum tipo de serviço foi excluído. Em uso: ${lista}. Troque o tipo nesses serviços antes de excluir.`, { bloqueados });
	}

	await publico.query('DELETE FROM tipos_serv WHERE CODIGO IN (:codigos)', { replacements: { codigos } });
	return registros;
}

/** Busca na lista de serviços da LC 116 para preencher o código e sugerir a descrição. */
async function buscarListaServicos(q) {
	const banco = await estrutura();
	if (!banco.lista) return { total: 0, data: [] };
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 200);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const valores = { limite, offset };
	const condicoes = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).map((p, i) => {
		const codigo = codigoLista(p);
		valores[`p${i}`] = `%${p}%`;
		valores[`c${i}`] = codigo ? codigo.lista : `${p}%`;
		return `(l.DESCRICAO LIKE :p${i} OR l.CODIGO_SERVICO LIKE :c${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM lista_servicos l ${where}`, valores);
	const data = await consultar(`SELECT l.CODIGO_SERVICO codigo_servico, l.DESCRICAO descricao,
		(SELECT t.CODIGO FROM tipos_serv t WHERE LPAD(TRIM(t.COD_LISTA), 5, '0') = l.CODIGO_SERVICO LIMIT 1) tipo
		FROM lista_servicos l ${where} ORDER BY l.CODIGO_SERVICO LIMIT :limite OFFSET :offset`, valores);
	return {
		total: Number(total),
		data: data.map((l) => ({ ...l, cod_lista: codigoLista(l.codigo_servico)?.exibicao || l.codigo_servico, tipo: l.tipo ? codificar(l.tipo) : null })),
	};
}

module.exports = { ErroTipoServico, codigoLista, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir, buscarListaServicos };
