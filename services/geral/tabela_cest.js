const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/tabela_cest_filtros');

/*
 * Tributações > Tabela CEST (Código Especificador da Substituição Tributária; SAX desktop: _Shared/Cest.pas e
 * u_cadastroTabelaCEST.pas): regras do cadastro, sem HTTP.
 *   - cada linha é um par CEST + NCM: o mesmo CEST aparece em várias linhas, uma por NCM (a NCM pode ser parcial,
 *     de 2 a 8 dígitos, e vale para as NCM que começam com ela; sem NCM, como o desktop permite);
 *   - CEST obrigatório com 7 dígitos (aceita 01.001.00); descrição obrigatória, até 512 caracteres;
 *   - o par CEST + NCM não se repete (o desktop recusava qualquer CEST já cadastrado na inclusão, o que impedia
 *     incluir outra NCM no mesmo CEST, e não conferia nada na alteração);
 *   - com a NCM completa (8 dígitos) que existe nas classificações fiscais, grava o vínculo (ID_CLASSFISCAL),
 *     como o desktop;
 *   - os produtos guardam o código CEST (cad_prod.CEST): a última linha de um CEST usado em produtos não é
 *     excluída (as linhas repetidas podem sair);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroTabelaCest com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 512;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroTabelaCest extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem a tabela CEST. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = { codigo: 'c.CODIGO', cest: 'c.CEST', ncm: 'c.NCM', descricao: 'c.DESCRICAO' };
const PRODUTOS = filtros.PRODUTOS;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (codigo) => helper.verificarCodificarPk(Number(codigo));
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const somenteDigitos = (valor) => String(valor ?? '').replace(/\D/g, '');
/** "0100100" -> "01.001.00" (como o CEST aparece na legislação). */
const formatarCest = (cest) => (/^\d{7}$/.test(cest) ? `${cest.slice(0, 2)}.${cest.slice(2, 5)}.${cest.slice(5)}` : cest);

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabela === undefined) cache.tabela = (await consultar("SHOW TABLES LIKE 'cad_cest'")).length > 0;
	if (!cache.tabela) throw new ErroTabelaCest('sem_tabela', SEM_TABELA);
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const textoCest = String(corpo.cest ?? '').trim();
	const cest = somenteDigitos(textoCest);
	if (!textoCest) problemas.push('Informe o CEST.');
	else if (!/^\d{7}$/.test(cest) || !/^[\d.\s]+$/.test(textoCest)) problemas.push('CEST inválido: use 7 dígitos (por exemplo, 01.001.00).');

	const textoNcm = String(corpo.ncm ?? '').trim();
	const ncm = somenteDigitos(textoNcm);
	if (textoNcm && (!/^[\d.\-\s]+$/.test(textoNcm) || ncm.length < 2 || ncm.length > 8)) problemas.push('NCM inválida: use de 2 a 8 dígitos (a NCM parcial vale para as que começam com ela).');

	const descricao = String(corpo.descricao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);

	return { dados: { cest, ncm, descricao }, problemas };
}

/** Valida tudo e devolve os dados para gravar (com o vínculo da classificação fiscal), ou lança ErroTabelaCest('invalido'). */
async function validar(corpo, codigoAtual = null) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const [repetido] = await consultar("SELECT CODIGO codigo FROM cad_cest WHERE CEST = :cest AND IFNULL(NCM, '') = :ncm AND CODIGO <> :atual LIMIT 1",
			{ ...dados, atual: codigoAtual || 0 });
		if (repetido) problemas.push(`O CEST ${formatarCest(dados.cest)} já está cadastrado ${dados.ncm ? `com a NCM ${dados.ncm}` : 'sem NCM'} (item ${codificar(repetido.codigo)}).`);
	}
	if (problemas.length) throw new ErroTabelaCest('invalido', problemas.join(' '), { erros: problemas });

	let idClassFiscal = 0;
	if (dados.ncm.length === 8) {
		const [classificacao] = await consultar("SELECT CODIGO codigo FROM class_fiscal WHERE REPLACE(REPLACE(REPLACE(NCM, '.', ''), '-', ''), '/', '') = :ncm ORDER BY CODIGO LIMIT 1", dados);
		idClassFiscal = classificacao ? Number(classificacao.codigo) : 0;
	}
	return { ...dados, id_classfiscal: idClassFiscal };
}

/** Item no formato da tela e do log: código codificado, produtos com o CEST e as outras NCM do mesmo CEST. */
async function ler(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT c.CODIGO codigo, c.CEST cest, IFNULL(c.NCM, '') ncm, IFNULL(c.DESCRICAO, '') descricao,
		IFNULL((SELECT CONCAT(TRIM(f.NCM), ' - ', TRIM(f.DESCRICAO)) FROM class_fiscal f WHERE f.CODIGO = c.ID_CLASSFISCAL AND c.ID_CLASSFISCAL > 0), '') classificacao,
		${PRODUTOS} produtos,
		(SELECT COUNT(*) FROM cad_cest o WHERE o.CEST = c.CEST AND o.CODIGO <> c.CODIGO) mesmo_cest,
		(SELECT COUNT(*) FROM cad_cest o WHERE o.CEST = c.CEST AND IFNULL(o.NCM, '') = IFNULL(c.NCM, '') AND o.CODIGO <> c.CODIGO) repetidos,
		(SELECT GROUP_CONCAT(DISTINCT o.NCM ORDER BY o.NCM SEPARATOR ', ') FROM cad_cest o WHERE o.CEST = c.CEST AND IFNULL(o.NCM, '') <> '' AND o.NCM <> IFNULL(c.NCM, '')) outras_ncm
		FROM cad_cest c WHERE c.CODIGO = :codigo`, { codigo });
	if (!linha) return null;
	return {
		...linha,
		codigo: codificar(linha.codigo),
		cest_formatado: formatarCest(linha.cest),
		produtos: Number(linha.produtos) || 0,
		mesmo_cest: Number(linha.mesmo_cest) || 0,
		repetidos: Number(linha.repetidos) || 0,
		outras_ncm: linha.outras_ncm || '',
	};
}

async function lerOuFalhar(codigo) {
	const item = await ler(codigo);
	if (!item) throw new ErroTabelaCest('nao_encontrado', `Item ${codificar(codigo)} da tabela CEST não encontrado.`);
	return item;
}

/** Listagem: busca (CEST com ou sem pontos, início da NCM ou palavras da descrição), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	await estrutura();
	const where = ['1 = 1'];
	const valores = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `c.DESCRICAO LIKE :p${i}`; }).join(' AND ')})`];
		const digitos = somenteDigitos(palavras[0]);
		if (palavras.length === 1 && /^[\d.\-]+$/.test(palavras[0]) && digitos) {
			valores.inicio = `${digitos}%`;
			busca.push('c.CEST LIKE :inicio', 'c.NCM LIKE :inicio');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroTabelaCest('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM cad_cest c WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT c.CODIGO codigo, c.CEST cest, IFNULL(c.NCM, '') ncm, IFNULL(c.DESCRICAO, '') descricao
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM cad_cest c WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, codigo: codificar(l.codigo), cest_formatado: formatarCest(l.cest) })) };
}

function ordenacao(ordemPedida, extras) {
	const padrao = 'c.CEST, c.NCM, c.CODIGO';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, c.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão (CEST, como o desktop) */ }
	return padrao;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [codigo] = await publico.query('INSERT INTO cad_cest (CEST, NCM, DESCRICAO, ID_CLASSFISCAL) VALUES (:cest, :ncm, :descricao, :id_classfiscal)', { replacements: dados });
	return ler(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	// O CEST está nos produtos: trocá-lo só se sobrar outra linha com o CEST antigo ou nenhum produto o usar
	if (dados.cest !== antes.cest && antes.produtos > 0 && antes.mesmo_cest === 0) {
		throw new ErroTabelaCest('invalido', `O CEST ${antes.cest_formatado} está em ${antes.produtos.toLocaleString('pt-BR')} produto(s) e esta é a única linha dele: troque o CEST nesses produtos antes de alterá-lo aqui.`);
	}
	await publico.query('UPDATE cad_cest SET CEST = :cest, NCM = :ncm, DESCRICAO = :descricao, ID_CLASSFISCAL = :id_classfiscal WHERE CODIGO = :codigo', { replacements: { ...dados, codigo } });
	return { antes, depois: await ler(codigo) };
}

/**
 * Exclui os itens informados, tudo ou nada: se algum não existir, ou se um CEST usado em produtos ficaria sem
 * nenhuma linha na tabela, nenhum é excluído. Devolve os itens excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroTabelaCest('invalido', 'Informe os itens da tabela CEST a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroTabelaCest('nao_encontrado', `Item(ns) da tabela CEST não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const usados = [...new Set(registros.filter((r) => r.produtos > 0).map((r) => r.cest))];
	const sobram = usados.length ? await consultar('SELECT CEST cest, COUNT(*) qtd FROM cad_cest WHERE CEST IN (:usados) AND CODIGO NOT IN (:codigos) GROUP BY CEST',
		{ usados, codigos }) : [];
	const restantes = new Map(sobram.map((l) => [String(l.cest), Number(l.qtd)]));
	const bloqueados = [...new Map(registros.filter((r) => r.produtos > 0 && !restantes.get(r.cest)).map((r) => [r.cest, r])).values()]
		.map((r) => ({ codigo: r.codigo, cest: r.cest_formatado, descricao: r.descricao, usos: [`${r.produtos.toLocaleString('pt-BR')} produto(s)`] }));
	if (bloqueados.length) {
		const texto = bloqueados.map((b) => `CEST ${b.cest}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroTabelaCest('em_uso', `Nenhum item da tabela CEST foi excluído. Em uso: ${texto}. Troque o CEST nesses produtos antes de excluir a última linha dele.`, { bloqueados });
	}

	await publico.query('DELETE FROM cad_cest WHERE CODIGO IN (:codigos)', { replacements: { codigos } });
	return registros;
}

/** Busca nas classificações fiscais (NCM ou descrição) para preencher a NCM. */
async function buscarClassificacoes(q) {
	await estrutura();
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 200);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const valores = { limite, offset };
	const condicoes = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`n${i}`] = `${somenteDigitos(p) || p}%`;
		return `(f.DESCRICAO LIKE :p${i} OR REPLACE(REPLACE(f.NCM, '.', ''), '-', '') LIKE :n${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM class_fiscal f ${where}`, valores);
	const data = await consultar(`SELECT f.CODIGO codigo, TRIM(f.NCM) ncm, TRIM(f.DESCRICAO) descricao FROM class_fiscal f ${where}
		ORDER BY f.NCM, f.CODIGO LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data: data.map((l) => ({ ...l, codigo: codificar(l.codigo), ncm_digitos: somenteDigitos(l.ncm).slice(0, 8) })) };
}

module.exports = { ErroTabelaCest, formatarCest, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir, buscarClassificacoes };
