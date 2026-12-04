const fs = require('fs');
const formidable = require('formidable');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const padronizados = require('../../services/vendas/padronizado');

/*
 * Venda e Faturamento > Cadastros > Padronizados (TForm_Padronizados / TCad_Padronizado do desktop): só a parte HTTP
 * (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/padronizado.
 *
 * Os de produtos e os de serviços (Serviços padronizados) usam as mesmas rotas: tipo=S na listagem, nos filtros e no
 * novo; as rotas por código seguem o tipo gravado.
 *
 *   GET    /padronizado_cadastro                    listagem (015.01; ?tipo=S serviços)
 *   GET    /padronizado_cadastro/filtros            catálogo do filtro avançado (?tipo=S serviços)
 *   GET    /padronizado_cadastro/tabelas            tabelas de preço e a padrão do usuário
 *   GET    /padronizado_cadastro/produto_item       produto para o item (?produto=&unidade=&tabela=)
 *   GET    /padronizado_cadastro/servico_item       serviço para o item (?servico=): descrição e preço de venda
 *   GET    /padronizado_cadastro/caracteristicas    características cadastradas
 *   GET    /padronizado_cadastro/foto/:foto         imagem de uma foto (sem token, para <img>; ?largura= miniatura)
 *   GET    /padronizado_cadastro/:id                padronizado completo (015.01)
 *   POST   /padronizado_cadastro                    novo (015.02)
 *   PUT    /padronizado_cadastro/:id                alterar (015.03)
 *   DELETE /padronizado_cadastro/:ids               excluir, tudo ou nada (015.04)
 *   GET|POST /padronizado_cadastro/:id/fotos, PUT /:id/fotos/ordem, PUT|DELETE /:id/fotos/:foto   fotos (015.03)
 */

const PERMISSOES = {
	consultar: ['015.01', 'Consultar', 'consultar os padronizados'],
	novo: ['015.02', 'Novo', 'cadastrar padronizados'],
	alterar: ['015.03', 'Alterar', 'alterar padronizados'],
	excluir: ['015.04', 'Excluir', 'excluir padronizados'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 015 - Padronizados';
const TAMANHO_MAX_FOTO = 5 * 1024 * 1024;

const LOG = {
	tabela: 'cad_padr', entidade: 'Padronizado',
	rotulos: {
		descricao: 'Descrição', identificacao: 'Identificação', ativo: 'Ativo', permitir_venda_sax: 'Permite venda no MaestriaTech', destacar: 'Destacar no site',
		integrar_wapstore: 'Integrar com a Wapstore', codigo_barras: 'Código de barras', numero_original: 'Nº original', outro_codigo: 'Outro código',
		marca: 'Marca', grupo: 'Grupo', subgrupo: 'Subgrupo', garantia: 'Garantia (meses)', peso: 'Peso (kg)', classificacao_fiscal: 'Classificação fiscal',
		origem: 'Origem', descricao_ecommerce: 'Descrição para o e-commerce', informacao: 'Informação (HTML)', aplicacao: 'Aplicação',
		observacao1: 'Observação 1', observacao2: 'Observação 2', observacao3: 'Observação 3', valor_total: 'Valor total', itens: 'Itens', foto: 'Foto',
	},
};

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Padronizados: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const resumoItens = (lista) => (lista || []).map((i) => `${i.seq}) ${i.produto} - ${i.produto_nome}: ${Number(i.quantidade).toLocaleString('pt-BR')} ${i.unidade_sigla || ''} × ${moeda(i.valor_unitario)}${i.valor_desconto ? ` − ${moeda(i.valor_desconto)}` : ''} = ${moeda(i.valor_total)}`).join('; ');
const comNome = (codigo, nome) => (codigo ? `${codigo}${nome ? ` - ${nome}` : ''}` : '');

/** Padronizado como aparece no log (antes/depois). */
const paraLog = (p) => p && ({
	descricao: p.descricao, identificacao: p.identificacao, ativo: p.ativo, permitir_venda_sax: p.permitir_venda_sax, destacar: p.destacar,
	integrar_wapstore: p.integrar_wapstore, codigo_barras: p.codigo_barras, numero_original: p.numero_original, outro_codigo: p.outro_codigo,
	marca: comNome(p.marca, p.marca_nome), grupo: comNome(p.grupo, p.grupo_nome), subgrupo: comNome(p.subgrupo, p.subgrupo_nome), garantia: p.garantia,
	peso: p.peso, classificacao_fiscal: comNome(p.classificacao_fiscal, p.classificacao_fiscal_nome), origem: p.origem_texto,
	descricao_ecommerce: p.descricao_ecommerce, informacao: p.informacao_html ? `${String(p.informacao_html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)}` : '',
	aplicacao: p.aplicacao, observacao1: p.observacao1, observacao2: p.observacao2, observacao3: p.observacao3, valor_total: p.valor_total, itens: resumoItens(p.itens),
});
const rotulo = (p) => `${p.codigo} - ${p.descricao}`;

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = padronizados.catalogo.colunas(padronizados.regras.tipoDe(req.query.tipo));
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await padronizados.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os padronizados');
	}
};

module.exports.filtros = function (req, res) {
	try {
		const c = padronizados.catalogo;
		res.json({ campos: catalogoPublico(c.campos(padronizados.regras.tipoDe(req.query.tipo))), atalhos: c.ATALHOS, origens: padronizados.regras.ORIGENS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.tabelas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json({
			...(await padronizados.tabelas(req.userId)),
			pode_trocar_tabela: await helper.verificarPermissao('017.36', req.userId),
			pode_abaixo_minimo: await helper.verificarPermissao('017.14', req.userId),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as tabelas de preço');
	}
};

module.exports.produtoItem = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await padronizados.produtoItem({ produto: codigoDe(req.query.produto), unidade: Number(req.query.unidade) || 0, tabela: Number(req.query.tabela) || 0 });
		if (!r) return res.status(404).json({ message: 'Produto não encontrado.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'carregar o produto');
	}
};

module.exports.servicoItem = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await padronizados.servicoItem(codigoDe(req.query.servico));
		if (!r) return res.status(404).json({ message: 'Serviço não encontrado.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'carregar o serviço');
	}
};

module.exports.caracteristicas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json({ data: await padronizados.caracteristicas(0) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as características');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const p = await padronizados.ler(codigoDe(req.params.id));
		if (!p) return res.status(404).json({ message: 'Padronizado não encontrado.' });
		res.json({ ...p, historico_id: helper.verificarCodificarPk(p.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o padronizado');
	}
};

/** Novo e Alterar: as mesmas regras; o log guarda os campos e o resumo dos itens. */
async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'novo')) return;
	try {
		const corpo = req.body || {};
		const permissoes = {
			trocarTabela: await helper.verificarPermissao('017.36', req.userId),
			abaixoMinimo: await helper.verificarPermissao('017.14', req.userId),
		};
		const dados = {
			...corpo, tipo: padronizados.regras.tipoDe(corpo.tipo), marca: codigoDe(corpo.marca), grupo: codigoDe(corpo.grupo), subgrupo: Number(corpo.subgrupo) || 0, classificacao_fiscal: codigoDe(corpo.classificacao_fiscal),
			itens: (Array.isArray(corpo.itens) ? corpo.itens : []).map((i) => ({ ...i, produto: codigoDe(i.produto) })),
		};
		const { antes, depois, pendencias } = await padronizados.gravar(codigo, dados, { usuario: req.userId, permissoes, confirmarIdentificacao: corpo.confirmar_identificacao === true });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		const fila = pendencias.length ? ` ${pendencias.length} aviso(s) às integrações entraram na fila.` : '';
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Padronizado ${rotulo(depois)} gravado.${fila}` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o padronizado');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const codigos = String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0);
		const excluidos = await padronizados.excluir(codigos);
		for (const p of excluidos) await auditoria.registrar(req, { ...LOG, registroId: p.codigo, acao: 'E', antes: paraLog(p), descricao: rotulo(p) });
		res.json({ message: `${excluidos.length} padronizado(s) excluído(s).`, excluidos: excluidos.map((p) => p.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os padronizados');
	}
};

// ---------------------------------------------------------------- fotos

/** Depois de mudar as fotos: log e o aviso FOTO_PADRONIZADO às integrações (como o bFotosAtualizadas do desktop). */
async function aposFotos(req, padronizado, antes, depois) {
	await auditoria.registrar(req, { ...LOG, registroId: padronizado.codigo, acao: 'A', antes: { foto: antes }, depois: { foto: depois }, descricao: rotulo(padronizado) });
	await padronizados.integracoes.avisar(null, padronizado.codigo, { cadastro: false, fotos: true }).catch((e) => console.error('[padronizado] aviso de fotos:', e.message));
}

module.exports.fotoListar = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json({ data: await padronizados.fotos.listar(codigoDe(req.params.id)), situacao: await padronizados.fotos.situacao() });
	} catch (erro) {
		responderErro(res, erro, 'carregar as fotos');
	}
};

module.exports.fotoArquivo = async function (req, res) {
	try {
		const imagem = await padronizados.fotos.arquivo(Number(req.params.foto) || 0);
		if (!imagem) return res.status(404).end();
		return await require('../../services/compras/produto_miniatura').responder(req, res, imagem);
	} catch (erro) {
		console.error('Padronizados: foto:', erro);
		res.status(500).end();
	}
};

module.exports.fotoEnviar = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	const form = new formidable.IncomingForm({ maxFileSize: TAMANHO_MAX_FOTO });
	form.parse(req, async (erroForm, campos, arquivos) => {
		const arquivo = arquivos && (arquivos.foto || Object.values(arquivos)[0]);
		const enviado = Array.isArray(arquivo) ? arquivo[0] : arquivo;
		try {
			if (erroForm) return res.status(422).json({ message: 'A foto deve ter até 5 MB.' });
			if (!enviado) return res.status(422).json({ message: 'Escolha a foto.' });
			const r = await padronizados.fotos.enviar(codigoDe(req.params.id), { buffer: fs.readFileSync(enviado.filepath), nome: enviado.originalFilename });
			await aposFotos(req, r.padronizado, '', `incluída: ${r.foto.descricao}`);
			res.json({ data: r.lista });
		} catch (erro) {
			responderErro(res, erro, 'incluir a foto');
		} finally {
			if (enviado && enviado.filepath) fs.unlink(enviado.filepath, () => {});
		}
	});
};

module.exports.fotoAlterar = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const r = await padronizados.fotos.alterar(codigoDe(req.params.id), Number(req.params.foto) || 0, req.body || {});
		const depois = r.lista.find((f) => f.codigo === r.antes.codigo) || {};
		const marcas = (f) => `${f.descricao} (MaestriaTech Marketplace ${f.plug4market}, MaestriaTech API ${f.api_sax}, Wapstore ${f.wapstore})`;
		await aposFotos(req, r.padronizado, marcas(r.antes), marcas(depois));
		res.json({ data: r.lista });
	} catch (erro) {
		responderErro(res, erro, 'alterar a foto');
	}
};

module.exports.fotoOrdenar = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const r = await padronizados.fotos.ordenar(codigoDe(req.params.id), (req.body || {}).ordem);
		await aposFotos(req, r.padronizado, '', `nova ordem: ${r.lista.map((f) => f.descricao).join(', ')}`);
		res.json({ data: r.lista });
	} catch (erro) {
		responderErro(res, erro, 'ordenar as fotos');
	}
};

module.exports.fotoRemover = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const r = await padronizados.fotos.remover(codigoDe(req.params.id), Number(req.params.foto) || 0);
		await aposFotos(req, r.padronizado, `removida: ${r.foto.descricao}`, '');
		res.json({ data: r.lista });
	} catch (erro) {
		responderErro(res, erro, 'remover a foto');
	}
};
