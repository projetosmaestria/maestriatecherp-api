const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const t = require('./tabelas');
const regras = require('./modelo_email_regras');
const { hoje } = require('./cadastro_simples');
const listagem = require('../../../utils/listagem_sql');
const { ErroFiltro } = require('../../../utils/filtro_avancado');
const filtros = require('./modelos_email_filtros');

/*
 * Configuração Modelo Email (TFRM_ConsultaConfiguracaoModelosEmail / TFRM_CadastroConfiguracaoModeloEmail do desktop):
 * modelos de texto com tags (principal.configuracao_modelo_email), usados no Enviar Email Personalizado.
 * ctx: { filiais (condição sobre m.LIG_ID_FILIAL), empresas (lista liberada; null = todas) }.
 *
 * Diferenças do desktop (erros corrigidos):
 * - alterar mantém a empresa e a data de cadastro do modelo (o desktop trocava pela empresa logada e pela data do dia)
 *   e o destinatário gravado (o desktop voltava para "Clientes" quem não mexia no campo);
 * - o formato (texto ou HTML) é escolhido no cadastro e vale no envio (no desktop o campo ficava escondido e o envio
 *   escolhia ao acaso);
 * - a lista mostra só os modelos das empresas liberadas, em ordem, e a prévia acompanha o modelo escolhido;
 * - a descrição é gravada como o usuário digitou, sem forçar maiúsculas.
 */

const NAO_ENCONTRADO = 'Modelo de e-mail não encontrado (ou de uma empresa não liberada para você).';
const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;

function paraTela(l, { comConteudo = false } = {}) {
	const r = {
		id: Number(l.id), descricao: l.descricao || '', empresa: Number(l.empresa) || 0, empresa_nome: l.empresa_nome || '',
		formato: l.formato === 'H' ? 'H' : 'M', destinatario: l.destinatario === 'F' ? 'F' : 'C', data_cadastro: l.data_cadastro || '',
	};
	if (comConteudo) r.configuracao = regras.desfazerEscape(regras.deCp1252(l.configuracao));
	return r;
}

const COLUNAS = `m.ID id, TRIM(m.DESCRICAO) descricao, m.LIG_ID_FILIAL empresa, TRIM(e.NOME_REDUZ) empresa_nome, m.FORMATO formato, m.TIPO_DESTINATARIO destinatario,
	${DATA('m.DATA_CADASTRO')} data_cadastro`;
const fonte = () => `FROM ${b.PRI()}.configuracao_modelo_email m LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = m.LIG_ID_FILIAL`;

const COM_TAGS = ['tags', 'tags_sem_valor'];

function prepararPagina(q) {
	try {
		return listagem.preparar(q, {
			campos: filtros.campos(), colunas: filtros.colunas(), permitido: () => true, ordenacoes: filtros.ORDENACOES, padrao: 'm.DESCRICAO, m.ID', desempate: 'm.ID',
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroBaixa(422, erro.message);
		throw erro;
	}
}

/** texto (descrição ou código), destinatario, empresa, avancado, colunas, ordem, offset, limit (-1 = exportação), somente_total. */
async function listar(q = {}, ctx) {
	const pagina = prepararPagina(q);
	const partes = ['m.ID <> 0'];
	const params = { ...pagina.valores };
	const dest = String(q.destinatario || '').toUpperCase();
	if (t.DESTINATARIOS[dest]) { partes.push('m.TIPO_DESTINATARIO = :dest'); params.dest = dest; }
	const txt = String(q.texto || '').trim();
	if (txt) {
		partes.push('(m.DESCRICAO LIKE :txt OR m.ID = :codigo)');
		Object.assign(params, { txt: `%${listagem.literalLike(txt)}%`, codigo: listagem.inteiro(txt) || -1 });
	}
	if (Number(q.empresa)) { partes.push('m.LIG_ID_FILIAL = :empresa'); params.empresa = Number(q.empresa); }
	const where = `${partes.join(' AND ')} ${ctx.filiais || ''}${pagina.condicao}`;
	const contar = b.consultar(`SELECT COUNT(*) total ${fonte()} WHERE ${where}`, params);
	if (String(q.somente_total) === '1') return { total: Number((await contar)[0].total) || 0 };

	// O texto só é lido quando a grid mostra alguma coluna de tags
	const comTags = String(q.colunas || '').split(',').some((c) => COM_TAGS.includes(c.trim()));
	const [[c], linhas] = await Promise.all([contar, b.consultar(`SELECT ${COLUNAS}${pagina.extras}${comTags ? ', m.CONFIGURACAO configuracao' : ''} ${fonte()} WHERE ${where}
		ORDER BY ${pagina.ordem} LIMIT ${pagina.limit} OFFSET ${pagina.offset}`, params)]);
	return {
		total: Number(c.total) || 0,
		data: linhas.map((l) => {
			const r = paraTela(l);
			if (l.col_tamanho !== undefined) r.col_tamanho = Number(l.col_tamanho) || 0;
			if (comTags) {
				const texto = regras.deCp1252(l.configuracao);
				Object.assign(r, { tags: regras.quantidade(texto), tags_sem_valor: regras.semValor(texto) });
			}
			return r;
		}),
	};
}

async function ler(id, ctx, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS}, m.CONFIGURACAO configuracao ${fonte()} WHERE m.ID = :id ${ctx.filiais || ''}${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l) throw new ErroBaixa(404, NAO_ENCONTRADO);
	const r = paraTela(l, { comConteudo: true });
	return { ...r, tags_sem_valor: regras.semValor(r.configuracao) };
}

function validar(body = {}, ctx) {
	const d = {
		descricao: String(body.descricao ?? '').trim().replace(/\s+/g, ' '),
		destinatario: String(body.destinatario || 'C').toUpperCase(),
		formato: String(body.formato || 'M').toUpperCase(),
		empresa: Number(body.empresa) || 0,
		configuracao: String(body.configuracao ?? ''),
	};
	const problemas = [];
	if (!d.descricao) problemas.push('Favor preencher o campo da descrição!');
	if (d.descricao.length > t.LIMITES.descricao) problemas.push(`A descrição tem até ${t.LIMITES.descricao} caracteres.`);
	if (!t.DESTINATARIOS[d.destinatario]) problemas.push('Destinatário: Clientes ou Fornecedores.');
	if (!t.FORMATOS[d.formato]) problemas.push('Formato: Texto ou HTML.');
	if (!d.empresa) problemas.push('Escolha a empresa do modelo.');
	else if (ctx.empresas && !ctx.empresas.includes(d.empresa)) problemas.push(`A empresa ${d.empresa} não está liberada para você.`);
	if (!d.configuracao.trim()) problemas.push('Escreva o texto do modelo.');
	if (d.configuracao.length > t.LIMITES.mensagem) problemas.push('O texto do modelo é grande demais.');
	return { d, problemas };
}

async function salvar(id, body, ctx) {
	const { d, problemas } = validar(body, ctx);
	if (problemas.length) throw new ErroBaixa(422, problemas.join(' '));
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const antes = id ? await ler(id, ctx, tr, { travar: true }) : null;
		const params = { ...d, configuracao: regras.paraCp1252(regras.escapar(d.configuracao)) };
		let codigo = antes ? antes.id : 0;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.configuracao_modelo_email SET DESCRICAO = :descricao, LIG_ID_FILIAL = :empresa, CONFIGURACAO = :configuracao, FORMATO = :formato,
				TIPO_DESTINATARIO = :destinatario WHERE ID = :id`, { ...params, id: codigo }, tr);
		} else {
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.configuracao_modelo_email (DESCRICAO, LIG_ID_FILIAL, CONFIGURACAO, FORMATO, DATA_CADASTRO, TIPO_DESTINATARIO)
				VALUES (:descricao, :empresa, :configuracao, :formato, :hoje, :destinatario)`, { ...params, hoje: hoje() }, tr);
		}
		return { antes, depois: await ler(codigo, ctx, tr) };
	});
}

/** Exclui os modelos, tudo ou nada: se algum não puder ser lido, nenhum sai. */
async function excluir(ids, ctx) {
	const codigos = [...new Set([].concat(ids).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((x, y) => x - y);
	if (!codigos.length) throw new ErroBaixa(422, 'Escolha os modelos para excluir.');
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const antes = [];
		const faltam = [];
		for (const id of codigos) {
			try {
				antes.push(await ler(id, ctx, tr, { travar: true }));
			} catch (erro) {
				if (!(erro instanceof ErroBaixa) || erro.status !== 404) throw erro;
				faltam.push(id);
			}
		}
		if (faltam.length) {
			if (codigos.length === 1) throw new ErroBaixa(404, NAO_ENCONTRADO);
			throw new ErroBaixa(409, `Nenhum modelo foi excluído: não encontrado ou de empresa não liberada para você (código ${faltam.join(', ')}). Desmarque e exclua os demais.`);
		}
		await b.executar(`DELETE FROM ${b.PRI()}.configuracao_modelo_email WHERE ID IN (:ids)`, { ids: codigos }, tr);
		return { antes };
	});
}

/** Prévia com valores de exemplo (o Visualizar do cadastro do desktop). */
const previa = (configuracao, dataHoje) => regras.aplicar(String(configuracao ?? ''), regras.valores({ ...regras.EXEMPLO, hoje: dataHoje }));

module.exports = { listar, ler, validar, salvar, excluir, previa };
