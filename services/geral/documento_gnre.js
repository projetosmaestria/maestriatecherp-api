const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/documento_gnre_filtros');
const { UFS } = require('../../controllers/geral/tabela_uf_gnre_filtros');

/*
 * Tributações > Documentos GNRe (SAX desktop: _Shared/forms_consulta/uFrmConsultaDocumentoGNRe.pas,
 * uFrmCadastroDocumentoGNRe.pas e entidade/uDocumentoGNRe.pas): regras do cadastro, sem HTTP.
 *   - UF (uma das 27) e tipo do documento obrigatórios; receita e código (até 10) e descrição (até 200)
 *     obrigatórios, em maiúsculas (o desktop gravava vazios);
 *   - o mesmo código não se repete na mesma UF e receita;
 *   - campo extra GNRe opcional; quando informado, precisa existir e ser da mesma UF do documento;
 *   - documento usado em guias GNRe ou nos parâmetros GNRe por estado não é excluído (o desktop excluía: a guia
 *     ficava apontando para um documento inexistente e o banco limpava os parâmetros sem avisar);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroDocumentoGnre com o tipo do problema.
 */

const TAMANHO_CODIGO = 10;
const TAMANHO_DESCRICAO = 200;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroDocumentoGnre extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de documentos GNRe. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = { codigo: 'd.ID', uf: 'd.UF', receita: 'd.RECEITA', codigo_gnre: 'd.CODIGO', descricao: 'd.DESCRICAO', tipo_documento: 'd.TIPO_DOCUMENTO' };
const USOS = [
	{ tabela: 'gnre', nome: 'guia(s) GNRe' },
	{ tabela: 'parametro_gnre_padrao_estado', nome: 'parâmetro(s) GNRe por estado' },
];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (codigo) => helper.verificarCodificarPk(Number(codigo));
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const nomes = ['documentos_gnre', 'campoextra_gnre', ...USOS.map((u) => u.tabela)];
		const existentes = await Promise.all(nomes.map((n) => consultar(`SHOW TABLES LIKE '${n}'`)));
		cache.tabelas = new Set(nomes.filter((_, i) => existentes[i].length > 0));
		cache.pronta = true;
	}
	if (!cache.tabelas.has('documentos_gnre')) throw new ErroDocumentoGnre('sem_tabela', SEM_TABELA);
	return cache.tabelas;
}

/** Expressões que dependem de tabelas que o banco do cliente pode não ter. */
function catalogoColunas(tabelas) {
	const catalogo = filtros.colunas();
	if (!tabelas.has('gnre')) catalogo.guias = { ...catalogo.guias, sql: '0' };
	if (!tabelas.has('parametro_gnre_padrao_estado')) catalogo.parametros = { ...catalogo.parametros, sql: '0' };
	if (!tabelas.has('campoextra_gnre')) catalogo.campo_extra = { ...catalogo.campo_extra, sql: "''" };
	return catalogo;
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const maiusculo = (campo) => String(corpo[campo] ?? '').trim().toUpperCase();
	const campoExtra = String(corpo.campo_extra_id ?? '').trim();
	const dados = {
		uf: maiusculo('uf'),
		receita: maiusculo('receita'),
		codigo_gnre: maiusculo('codigo_gnre'),
		descricao: maiusculo('descricao'),
		tipo_documento: maiusculo('tipo_documento'),
		campo_extra_id: campoExtra === '' || campoExtra === '0' ? 0 : codigoReal(campoExtra),
	};
	const problemas = [];
	if (!UFS.includes(dados.uf)) problemas.push('Escolha a UF.');
	for (const [campo, rotulo, artigo] of [['receita', 'receita', 'a'], ['codigo_gnre', 'código', 'o']]) {
		if (!dados[campo]) problemas.push(`Informe ${artigo} ${rotulo}.`);
		else if (dados[campo].length > TAMANHO_CODIGO) problemas.push(`${artigo.toUpperCase()} ${rotulo} deve ter até ${TAMANHO_CODIGO} caracteres.`);
	}
	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	if (!filtros.TIPOS[dados.tipo_documento]) problemas.push('Escolha o tipo do documento.');
	if (campoExtra && campoExtra !== '0' && !(dados.campo_extra_id > 0)) problemas.push(`Campo extra inválido: "${campoExtra}".`);
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroDocumentoGnre('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	const tabelas = await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const [repetido] = await consultar(`SELECT ID codigo FROM documentos_gnre
			WHERE UF = :uf AND UPPER(TRIM(RECEITA)) = :receita AND UPPER(TRIM(CODIGO)) = :codigo AND ID <> :atual LIMIT 1`,
			{ uf: dados.uf, receita: dados.receita, codigo: dados.codigo_gnre, atual: codigoAtual || 0 });
		if (repetido) problemas.push(`Já existe o documento ${dados.codigo_gnre} da receita ${dados.receita} em ${dados.uf} (código interno ${codificar(repetido.codigo)}).`);
		if (dados.campo_extra_id) {
			const [campo] = tabelas.has('campoextra_gnre') ? await consultar('SELECT UF uf FROM campoextra_gnre WHERE ID = :id', { id: dados.campo_extra_id }) : [];
			if (!campo) problemas.push(`Campo extra GNRe ${codificar(dados.campo_extra_id)} não encontrado.`);
			else if (campo.uf !== dados.uf) problemas.push(`O campo extra escolhido é de ${campo.uf}; escolha um campo extra de ${dados.uf}.`);
		}
	}
	if (problemas.length) throw new ErroDocumentoGnre('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Documento no formato da tela e do log (código codificado, nomes do tipo e do campo extra, usos). */
async function ler(codigo) {
	const tabelas = await estrutura();
	const catalogo = catalogoColunas(tabelas);
	const [linha] = await consultar(`SELECT d.ID codigo, d.UF uf, IFNULL(d.RECEITA, '') receita, IFNULL(d.CODIGO, '') codigo_gnre, d.DESCRICAO descricao,
		IFNULL(d.TIPO_DOCUMENTO, 'CHAVE_NFE') tipo_documento, IFNULL(d.CAMPOEXTRA_GNRE_ID, 0) campo_extra_id,
		${catalogo.campo_extra.sql} campo_extra, ${catalogo.guias.sql} guias, ${catalogo.parametros.sql} parametros
		FROM documentos_gnre d WHERE d.ID = :codigo`, { codigo });
	if (!linha) return null;
	return {
		...linha,
		codigo: codificar(linha.codigo),
		tipo_documento_nome: filtros.TIPOS[linha.tipo_documento] || '',
		campo_extra_id: Number(linha.campo_extra_id) ? codificar(linha.campo_extra_id) : '',
		campo_extra: linha.campo_extra || '',
		guias: Number(linha.guias) || 0,
		parametros: Number(linha.parametros) || 0,
	};
}

async function lerOuFalhar(codigo) {
	const documento = await ler(codigo);
	if (!documento) throw new ErroDocumentoGnre('nao_encontrado', `Documento GNRe ${codificar(codigo)} não encontrado.`);
	return documento;
}

/** Listagem: UF, busca (palavras na descrição, código ou receita; ou o código interno), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const tabelas = await estrutura();
	const where = ['1 = 1'];
	const valores = {};
	const uf = String(q.uf || '').toUpperCase();
	if (UFS.includes(uf)) {
		valores.uf = uf;
		where.push('d.UF = :uf');
	}
	if (filtros.TIPOS[q.tipo]) {
		valores.tipo = q.tipo;
		where.push("IFNULL(d.TIPO_DOCUMENTO, 'CHAVE_NFE') = :tipo");
	}
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		// Como o desktop: descrição, código ou receita (todas as palavras); ou o código interno
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `(d.DESCRICAO LIKE :p${i} OR d.CODIGO LIKE :p${i} OR d.RECEITA LIKE :p${i})`; }).join(' AND ')})`];
		if (palavras.length === 1 && codigoReal(palavras[0])) {
			valores.codigo = codigoReal(palavras[0]);
			busca.push('d.ID = :codigo');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const campos = filtros.campos();
			if (!tabelas.has('gnre')) campos.guias = { ...campos.guias, sql: '0' };
			const compilado = compilar(q.avancado, campos, { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroDocumentoGnre('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM documentos_gnre d WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = catalogoColunas(tabelas);
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT d.ID codigo, d.UF uf, IFNULL(d.RECEITA, '') receita, IFNULL(d.CODIGO, '') codigo_gnre, d.DESCRICAO descricao,
		IFNULL(d.TIPO_DOCUMENTO, 'CHAVE_NFE') tipo_documento, ${filtros.casoTipo} tipo_documento_nome
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM documentos_gnre d WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, codigo: codificar(l.codigo) })) };
}

function ordenacao(ordemPedida, extras) {
	const padrao = 'd.UF, d.RECEITA, d.CODIGO, d.ID';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, d.ID`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

const COLUNAS = { uf: 'UF', receita: 'RECEITA', codigo_gnre: 'CODIGO', descricao: 'DESCRICAO', tipo_documento: 'TIPO_DOCUMENTO', campo_extra_id: 'CAMPOEXTRA_GNRE_ID' };
// Campo extra vazio fica NULL, como o banco aceita (a coluna tem chave estrangeira em alguns clientes)
const paraBanco = (dados) => ({ ...dados, campo_extra_id: dados.campo_extra_id || null });

async function incluir(corpo) {
	const dados = paraBanco(await validar(corpo));
	const [codigo] = await principal.query(`INSERT INTO documentos_gnre (${Object.values(COLUNAS).join(', ')}) VALUES (${Object.keys(COLUNAS).map((c) => `:${c}`).join(', ')})`,
		{ replacements: dados });
	return ler(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = paraBanco(await validar(corpo, codigo));
	await principal.query(`UPDATE documentos_gnre SET ${Object.entries(COLUNAS).map(([c, coluna]) => `${coluna} = :${c}`).join(', ')} WHERE ID = :codigo`,
		{ replacements: { ...dados, codigo } });
	return { antes, depois: await ler(codigo) };
}

/**
 * Exclui os documentos informados, tudo ou nada: se algum não existir ou estiver em guias GNRe ou nos parâmetros
 * GNRe por estado, nenhum é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroDocumentoGnre('invalido', 'Informe os documentos GNRe a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroDocumentoGnre('nao_encontrado', `Documento(s) GNRe não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.guias || r.parametros).map((r) => ({
		codigo: r.codigo,
		descricao: `${r.uf} ${r.receita}/${r.codigo_gnre} - ${r.descricao}`,
		usos: [r.guias && `${r.guias.toLocaleString('pt-BR')} ${USOS[0].nome}`, r.parametros && `${r.parametros.toLocaleString('pt-BR')} ${USOS[1].nome}`].filter(Boolean),
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroDocumentoGnre('em_uso', `Nenhum documento GNRe foi excluído. Em uso: ${lista}.`, { bloqueados });
	}

	await principal.query('DELETE FROM documentos_gnre WHERE ID IN (:codigos)', { replacements: { codigos } });
	return registros;
}

/** Busca de campos extras GNRe de uma UF (para o formulário). */
async function buscarCamposExtras(q) {
	const tabelas = await estrutura();
	if (!tabelas.has('campoextra_gnre')) return { total: 0, data: [] };
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 200);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const valores = { limite, offset, uf: String(q.uf || '').toUpperCase() };
	const condicoes = ['c.UF = :uf', ...String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		return `(c.DESCRICAO LIKE :p${i} OR c.CODIGO LIKE :p${i} OR c.RECEITA LIKE :p${i})`;
	})];
	const where = `WHERE ${condicoes.join(' AND ')}`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM campoextra_gnre c ${where}`, valores);
	const data = await consultar(`SELECT c.ID codigo, c.UF uf, IFNULL(c.RECEITA, '') receita, IFNULL(c.CODIGO, '') codigo_gnre, c.DESCRICAO descricao
		FROM campoextra_gnre c ${where} ORDER BY c.RECEITA, c.CODIGO, c.ID LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data: data.map((l) => ({ ...l, codigo: codificar(l.codigo) })) };
}

module.exports = { ErroDocumentoGnre, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, excluir, buscarCamposExtras };
