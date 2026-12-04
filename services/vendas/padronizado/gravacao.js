const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const integracoes = require('./integracoes');
const fotos = require('./fotos');
const { PUB, PRI } = require('./catalogo');

/*
 * Gravação do cadastro de padronizados (CadPadronizado.btnGravarClick e Padronizados.btnExcluirClick do desktop), numa
 * transação: cabeçalho, itens e características juntos (o desktop apagava e regravava sem transação: uma falha no
 * meio deixava o padronizado sem itens). Diferenças de propósito:
 *   - o código do padronizado novo vem do INSERT (o desktop relia "o último com esta descrição");
 *   - o peso guarda as casas decimais (o desktop gravava como inteiro);
 *   - os itens novos ou alterados passam pelas regras de preço do desktop: trocar a tabela padrão do vendedor exige a
 *     permissão 017.36 e o valor líquido abaixo do preço mínimo exige a 017.14 (o desktop só conferia na digitação);
 *     itens que não mudaram ficam como estão, mesmo com o preço da tabela tendo mudado depois;
 *   - alterar a informação HTML limpa o RTF, e o desktop refaz o RTF a partir do HTML ao abrir o editor;
 *   - a exclusão leva as fotos, as características e as configurações das integrações, e é recusada para o padronizado
 *     usado em vendas ou já publicado em algum marketplace (o desktop apagava só os itens e deixava o resto órfão);
 *   - nos padronizados de serviços, o item é conferido no cadastro de serviços, sem unidade e sem tabela de preço (o
 *     desktop conferia o preço e o desconto máximo no cadastro de produtos, com o código do serviço).
 */

const CHAVES_LOG = ['descricao', 'identificacao', 'ativo', 'permitir_venda_sax', 'destacar', 'integrar_wapstore', 'codigo_barras', 'numero_original',
	'outro_codigo', 'marca', 'grupo', 'subgrupo', 'garantia', 'peso', 'classificacao_fiscal', 'origem', 'descricao_ecommerce', 'aplicacao',
	'observacao1', 'observacao2', 'observacao3'];

async function conferirReferencias(t, c) {
	const problemas = [];
	const existe = async (sql, repl) => (await b.consultar(sql, repl, t)).length > 0;
	if (c.marca && !(await existe(`SELECT 1 FROM ${PUB()}.cad_pmar WHERE CODIGO = :c`, { c: c.marca }))) problemas.push(`A marca ${c.marca} não existe.`);
	if (c.grupo && !(await existe(`SELECT 1 FROM ${PUB()}.cad_pgru WHERE CODIGO = :c`, { c: c.grupo }))) problemas.push(`O grupo ${c.grupo} não existe.`);
	if (c.subgrupo && !(await existe(`SELECT 1 FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :c`, { g: c.grupo, c: c.subgrupo }))) problemas.push(`O subgrupo ${c.subgrupo} não é do grupo ${c.grupo}.`);
	if (c.classificacao_fiscal && !(await existe(`SELECT 1 FROM ${PUB()}.class_fiscal WHERE CODIGO = :c`, { c: c.classificacao_fiscal }))) problemas.push(`A classificação fiscal ${c.classificacao_fiscal} não existe.`);
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/**
 * Regras de preço e de cadastro dos itens novos ou alterados. permissoes: { trocarTabela (017.36), abaixoMinimo (017.14) }.
 * Lança ErroBaixa(422) com todos os problemas.
 */
async function conferirItens(t, lista, gravados, { tabelaPadrao, permissoes }) {
	const porProduto = new Map(gravados.map((i) => [i.produto, i]));
	const problemas = [];
	const tabelas = new Set((await b.consultar(`SELECT CODIGO AS c FROM ${PUB()}.tab_precos`, {}, t)).map((l) => Number(l.c)));
	for (const item of lista) {
		const n = String(item.seq).padStart(3, '0');
		const info = await consulta.produtoItem({ produto: item.produto, unidade: item.unidade, tabela: item.tabela }, t);
		if (!info) { problemas.push(`Item ${n}: o produto ${item.produto} não existe.`); continue; }
		if (!info.unidades.length) { problemas.push(`Item ${n}: o produto ${item.produto} não tem unidade cadastrada.`); continue; }
		if (!info.unidades.some((u) => u.codigo === item.unidade)) item.unidade = info.unidade;
		if (item.tabela && !tabelas.has(item.tabela)) { problemas.push(`Item ${n}: a tabela de preço ${item.tabela} não existe.`); continue; }
		if (!regras.itemAlterado(item, porProduto.get(item.produto))) continue;
		if (info.fracionavel === 'N' && Math.abs(item.quantidade - Math.round(item.quantidade)) > 1e-7) problemas.push(`Item ${n}: a unidade ${info.unidade_sigla} não aceita quantidade fracionada.`);
		if (item.tabela && tabelaPadrao && item.tabela !== tabelaPadrao && !permissoes.trocarTabela) {
			problemas.push(`Item ${n}: usar outra tabela de preço que não a sua padrão exige a permissão 017.36 (Venda e Faturamento > Orçamentos/Pedidos).`);
		}
		const liquido = item.quantidade > 0 ? item.valor_total / item.quantidade : 0;
		if (!permissoes.abaixoMinimo && info.preco_minimo !== null && liquido < info.preco_minimo - 0.005) {
			problemas.push(`Item ${n} (${info.produto.descricao}): o valor líquido de R$ ${b.moeda(liquido)} fica abaixo do preço mínimo de R$ ${b.moeda(info.preco_minimo)}${info.promocao ? ' (preço promocional)' : ''}. Vender abaixo do mínimo exige a permissão 017.14.`);
		}
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

const SQL_CAMPOS = `DESCRICAO = :descricao, IDENTIFICACAO = :identificacao, VALOR_TOTAL = :total, ATIVO = :ativo, NUM_FABRICANTE = :codigo_barras,
	NUM_ORIGINAL = :numero_original, OUTRO_COD = :outro_codigo, MARCA_ID = :marca, GRUPO_ID = :grupo, SUBGRUPO_ID = :subgrupo, GARANTIA = :garantia,
	APLICACAO = CONVERT(:aplicacao USING latin1), OBSERVACOES1 = :observacao1, OBSERVACOES2 = :observacao2, OBSERVACOES3 = :observacao3, PESO = :peso,
	CLASSIFICACAO_FISCAL_ID = :classificacao_fiscal, ORIGEM = :origem, INFORMACAO_HTML = CONVERT(:informacao_html USING latin1),
	DESCRICAO_ECOMMERCE = :descricao_ecommerce, PERMITIR_VENDA_SAX = :permitir_venda_sax, INTEGRAR_WAPSTORE = :integrar_wapstore, DESTACAR = :destacar`;

/** Itens de serviço: o serviço precisa existir no cadastro de serviços. */
async function conferirServicos(t, lista) {
	const codigos = lista.map((i) => i.produto);
	const existentes = new Set((await b.consultar(`SELECT CODIGO AS c FROM ${PUB()}.cad_serv WHERE CODIGO IN (:codigos)`, { codigos }, t)).map((l) => Number(l.c)));
	const problemas = lista.filter((i) => !existentes.has(i.produto)).map((i) => `Item ${String(i.seq).padStart(3, '0')}: o serviço ${i.produto} não existe.`);
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/**
 * Grava o padronizado (novo sem `codigo`; o tipo do novo vem em dados.tipo: 'S' serviços, senão produtos; o do
 * existente é o gravado). dados: cabeçalho + itens + caracteristicas. opcoes: { usuario, permissoes,
 * confirmarIdentificacao }. Identificação repetida volta 409 { tipo: 'identificacao' } para a tela confirmar (como o
 * desktop pergunta "Deseja continuar?"); descrição repetida é recusada. Devolve { antes, depois, pendencias }.
 */
async function gravar(codigo, dados, { usuario, permissoes = {}, confirmarIdentificacao = false } = {}) {
	const c = regras.cabecalho(dados);
	return b.emTransacao(null, async (t) => {
		const antes = codigo ? await consulta.cabecalho(codigo, t, { travar: true }) : null;
		if (codigo && !antes) throw regras.erro(404, `Padronizado ${codigo} não encontrado.`);
		const tipo = antes ? antes.prod_serv : regras.tipoDe(dados.tipo);
		const lista = regras.itens(dados.itens, tipo);
		const total = regras.totalPadronizado(lista);
		const itensAntes = antes ? await consulta.itens(antes.codigo, t, tipo) : [];
		const rep = await consulta.repetidos({ descricao: c.descricao, identificacao: c.identificacao, codigo: antes ? antes.codigo : 0, tipo }, t);
		if (rep.descricao.length) throw regras.erro(409, `Já existe outro padronizado com esta descrição: cód. ${rep.descricao.join(', ')}.`);
		if (rep.identificacao.length && !confirmarIdentificacao) {
			throw regras.erro(409, `Já existe outro padronizado com esta identificação: cód. ${rep.identificacao.join(', ')}. Deseja gravar mesmo assim?`, { tipo: 'identificacao', codigos: rep.identificacao });
		}
		await conferirReferencias(t, c);
		if (tipo === 'S') await conferirServicos(t, lista);
		else await conferirItens(t, lista, itensAntes, { tabelaPadrao: await consulta.tabelaPadrao(usuario, t), permissoes });
		const caracCatalogo = await consulta.caracteristicas(0, t);
		const carac = regras.caracteristicas(dados.caracteristicas, caracCatalogo);

		const valores = { ...c, total };
		let id = antes ? antes.codigo : 0;
		if (antes) {
			const limparRtf = (antes.informacao_html || '') !== c.informacao_html;
			await b.executar(`UPDATE ${PUB()}.cad_padr SET ${SQL_CAMPOS}${limparRtf ? ", INFORMACAO_RTF = ''" : ''} WHERE CODIGO = :id`, { ...valores, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${PUB()}.cad_padr SET ${SQL_CAMPOS}, PROD_SERV = :tipo, DATA_CADASTRO = :hoje, INFORMACAO_RTF = ''`, { ...valores, tipo, hoje: b.agora().data }, t));
		}
		await b.executar(`DELETE FROM ${PUB()}.ite_padr WHERE PADRONIZADO = :id`, { id }, t);
		for (const i of lista) {
			await b.executar(`INSERT INTO ${PUB()}.ite_padr (PADRONIZADO, SEQ, PROD_SERV, QUANTIDADE, TABELA_PRECOS, VALOR_UNITARIO, VALOR_SUBTOTAL,
				PERCENTUAL_DESCONTO, VALOR_DESCONTO, VALOR_TOTAL, UNIDADE) VALUES (:id, :seq, :produto, :quantidade, :tabela, :valor_unitario, :valor_subtotal,
				:percentual_desconto, :valor_desconto, :valor_total, :unidade)`, { id, ...i }, t);
		}
		await b.executar(`DELETE FROM ${PUB()}.caracteristica_padronizado WHERE PADRONIZADO_ID = :id`, { id }, t);
		for (const x of carac) {
			await b.executar(`INSERT INTO ${PUB()}.caracteristica_padronizado (PADRONIZADO_ID, CARACTERISTICA_ID, VALOR, MULT) VALUES (:id, :caracteristica, :valor, :mult)`, { id, ...x }, t);
		}
		const pendencias = await integracoes.avisar(t, id, { cadastro: true, preco: !antes || Math.abs(antes.valor_total - total) >= 0.005 });
		const depois = await consulta.cabecalho(id, t);
		return {
			antes: antes ? { ...antes, itens: itensAntes } : null,
			depois: { ...depois, itens: await consulta.itens(id, t, tipo) },
			pendencias,
		};
	});
}

// Tabelas que guardam o que já foi criado no marketplace: com linha nelas, o padronizado não é excluído (inative)
const PUBLICADOS = [
	['publico', 'padronizado_tray_ids'], ['publico', 'padronizado_lojaintegrada_ids'], ['publico', 'padronizado_sisecommerce_ids'],
	['publico', 'padronizado_wapstore_ids'], ['publico', 'padronizado_cd_tray_ids'], ['principal', 'padronizado_magento2_ids'],
];
// Configurações por empresa que saem junto com o padronizado
const CONFIGURACOES = [
	['publico', 'padronizado_plug4market_anuncio'], ['publico', 'padronizado_plug4market_filial'], ['publico', 'padronizado_tray_filial'],
	['publico', 'padronizado_lojaintegrada_filial'], ['publico', 'padronizado_sisecommerce_filial'], ['publico', 'categoria_padronizado_wapstore'],
	['principal', 'padronizado_magento2_filial'], ['principal', 'padronizado_magento2_lojas'],
];
const banco = (nome) => (nome === 'publico' ? PUB() : PRI());

/** Motivo para não excluir (usado em vendas ou publicado num marketplace) ou ''. */
async function motivoParaManter(t, p, existe) {
	const u = await consulta.uso(p.codigo, t, p.prod_serv);
	if (u.orcamentos || u.notas) return `está em ${[u.orcamentos && `${u.orcamentos} orçamento(s)/pedido(s)`, u.notas && `${u.notas} nota(s)`].filter(Boolean).join(' e ')}`;
	if (p.wapstore_id > 0) return 'já foi criado na Wapstore';
	for (const [nomeBanco, tabela] of PUBLICADOS) {
		if (!existe(nomeBanco, tabela)) continue;
		const [x] = await b.consultar(`SELECT COUNT(*) AS q FROM ${banco(nomeBanco)}.${tabela} WHERE PADRONIZADO_ID = :c`, { c: p.codigo }, t);
		if (Number(x.q)) return `já foi publicado num marketplace (${tabela.replace(/^padronizado_|_ids$/g, '')})`;
	}
	if (existe('publico', 'padronizado_plug4market_anuncio')) {
		const [x] = await b.consultar(`SELECT COUNT(*) AS q FROM ${PUB()}.padronizado_plug4market_anuncio WHERE PADRONIZADO_ID = :c AND IFNULL(PLUG4MARKET_ID, '') NOT IN ('', '0')`, { c: p.codigo }, t);
		if (Number(x.q)) return 'já foi anunciado na MaestriaTech Marketplace';
	}
	return '';
}

/** Exclui os padronizados (tudo ou nada). Devolve os excluídos (cabeçalho + itens, para o log). */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um padronizado.');
	const feito = await b.emTransacao(null, async (t) => {
		const existe = await consulta.tabelasExistentes(t);
		const alvos = [];
		const recusados = [];
		for (const codigo of lista) {
			const p = await consulta.cabecalho(codigo, t, { travar: true });
			if (!p) { recusados.push(`Padronizado ${codigo}: não encontrado.`); continue; }
			const motivo = await motivoParaManter(t, p, existe);
			if (motivo) recusados.push(`${p.codigo} - ${p.descricao}: ${motivo}. Para tirá-lo das vendas, inative-o.`);
			else alvos.push({ ...p, itens: await consulta.itens(p.codigo, t, p.prod_serv) });
		}
		if (recusados.length) {
			throw regras.erro(409, lista.length === 1 ? `Não é possível excluir o padronizado ${recusados[0]}` : `${recusados.length} padronizado(s) não podem ser excluídos, então nenhum foi: ${recusados.join(' ')}`, recusados);
		}
		const arquivos = [];
		for (const p of alvos) {
			arquivos.push(...await fotos.removerTodas(t, p.codigo));
			for (const [nomeBanco, tabela] of CONFIGURACOES) {
				if (existe(nomeBanco, tabela)) await b.executar(`DELETE FROM ${banco(nomeBanco)}.${tabela} WHERE PADRONIZADO_ID = :c`, { c: p.codigo }, t);
			}
			await b.executar(`DELETE FROM ${PUB()}.caracteristica_padronizado WHERE PADRONIZADO_ID = :c`, { c: p.codigo }, t);
			await b.executar(`DELETE FROM ${PUB()}.ite_padr WHERE PADRONIZADO = :c`, { c: p.codigo }, t);
			await b.executar(`DELETE FROM ${PUB()}.cad_padr WHERE CODIGO = :c`, { c: p.codigo }, t);
		}
		return { alvos, arquivos };
	});
	// Os arquivos de foto gravados pelo SAX Web saem só depois do commit
	fotos.apagarArquivos(feito.arquivos);
	return feito.alvos;
}

module.exports = { gravar, excluir, CHAVES_LOG };
