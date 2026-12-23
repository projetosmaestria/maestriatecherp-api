const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const html = require('../../services/documentos/html_seguro');
const motor = require('../../services/documentos/motor');
const catalogo = require('../../services/documentos/catalogo');
const { formatar } = require('../../services/documentos/formatar');
const modelos = require('../../services/documentos/modelos');
const venda = require('../../services/documentos/provedores/venda');
const livroFiscal = require('../../services/documentos/provedores/livro_fiscal');
const reciboRecebimento = require('../../services/documentos/provedores/recebimento');
const producao = require('../../services/documentos/provedores/producao');
const emissaoOrdem = require('../../services/ppcp/emissao_ordem');
const { mensagem: mensagemPpcp } = require('../../middlewares/permissao_ppcp');
const filtrosModelo = require('./documento_modelo_filtros');

/*
 * Parâmetros > Modelos de documentos (SAX Web): só a parte HTTP (permissão, requisição, resposta e auditoria).
 * Regras em services/documentos/ (modelos.js, motor.js, catalogo.js, importacao_desktop.js, provedores/).
 *
 * Permissão 1034 - Modelos de documentos (scripts_banco/script_modelos_documentos.sql; desktop: PERMISSOES.xml e o
 * VENDAS-TREEVIEW.TRV, em Configurações ao lado da 080): .01 Consultar, .02 Novo, .03 Alterar, .04 Excluir,
 * .05 Relatórios (exportação, conferida no front), .06 Importar do desktop, .07 Definir como padrão.
 *
 * Imprimir com um modelo (POST /documento_modelo/render) não usa a 1034: vale a permissão de imprimir o registro, como
 * no desktop (uFuncoesImpressaoOrcamento.pas: 017.09 Visualizar em orçamentos, OS, devoluções e contratos em aberto,
 * 019.08 nos que já são pedido), mais a consulta e a visibilidade do registro (as do GET /pedidos_venda/:id) e a
 * liberação do modelo ao usuário.
 *
 * A ordem de produção (tipo ordem_producao, informado junto com o registro) segue a tela dela: 424.04 para imprimir,
 * 424.10 para reimprimir (a emissão fica em impressao_relatorios e no histórico da ordem) e a visibilidade do PPCP.
 */

const PERMISSAO = { consultar: '1034.01', novo: '1034.02', alterar: '1034.03', excluir: '1034.04', relatorios: '1034.05', importar: '1034.06', padrao: '1034.07' };
const NOME_FUNCAO = { '1034.01': 'Consultar', '1034.02': 'Novo', '1034.03': 'Alterar', '1034.04': 'Excluir', '1034.05': 'Relatórios', '1034.06': 'Importar do desktop', '1034.07': 'Definir como padrão' };
// Mesmo caminho da tela (mensagem_sem_permissao + permissoes_grupos() de app/Helpers/Permission_helper.php do front)
const INICIO_CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const CAMINHO = `${INICIO_CAMINHO} &gt; Aba Venda e Faturamento &gt; Configurações &gt; 1034 - Modelos de documentos`;
const caminhoPermissao = (codigo) => `${CAMINHO} &gt; Marcar ${NOME_FUNCAO[codigo]} (${codigo})`;
const CAMINHO_017 = 'Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço &gt; Marcar Visualizar (017.09)';
const CAMINHO_019 = 'Aba Venda e Faturamento &gt; Venda &gt; 019 - Contratos (finalizados)/Pedidos &gt; Marcar Visualizar (019.08)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_modelo: 404 };

const LOG = {
	tabela: 'documento_modelo', entidade: 'Modelo de documento',
	rotulos: {
		descricao: 'Descrição', tipo: 'Tipo de documento', empresa: 'Empresa', padrao: 'Padrão', situacao: 'Situação', liberacao: 'Liberação',
		usuarios: 'Usuários liberados', texto: 'Texto do documento', cabecalho: 'Cabeçalho', rodape: 'Rodapé', pagina: 'Página', versao: 'Versão', origem: 'Origem',
	},
};
function paraLog(m) {
	const p = m.pagina || motor.PAGINA_PADRAO;
	return {
		descricao: m.descricao, tipo: m.tipo_nome, empresa: m.filial ? `${m.filial} - ${m.empresa_nome || ''}` : 'Todas as empresas',
		padrao: m.padrao ? 'Sim' : 'Não', situacao: m.ativo === false ? 'Inativo' : 'Ativo', liberacao: m.todos ? 'Todos os usuários' : 'Usuários escolhidos',
		usuarios: (m.usuarios_liberados || []).map((u) => `${u.codigo} - ${u.nome}`).join(', '),
		texto: m.conteudo !== undefined ? html.textoPuro(m.conteudo).slice(0, 2000) : undefined,
		cabecalho: m.cabecalho !== undefined ? html.textoPuro(m.cabecalho).slice(0, 500) : undefined,
		rodape: m.rodape !== undefined ? html.textoPuro(m.rodape).slice(0, 500) : undefined,
		pagina: `A4 ${p.orientacao}, margens ${p.margem_superior}/${p.margem_direita}/${p.margem_inferior}/${p.margem_esquerda} mm, cabeçalho ${p.altura_cabecalho} mm, rodapé ${p.altura_rodape} mm, fonte ${p.fonte_tamanho} pt`,
		versao: String(m.versao || 1), origem: m.origem_nome,
	};
}

async function barrarSemPermissao(req, res, acao, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminhoPermissao(codigo)}</small>`,
		permissao: codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof modelos.ErroModelo) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	if (erro instanceof venda.ErroProvedor) return res.status(erro.status || 422).json({ message: erro.message, ...erro.extra });
	if (erro && erro.parent && erro.parent.errno === 1146) {
		return res.status(409).json({ message: 'As tabelas dos modelos de documentos ainda não existem nesta base: aplique scripts_banco/script_modelos_documentos.sql (ou a versão do script do MaestriaTech desktop).' });
	}
	console.error(`Modelos de documentos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /documento_modelo */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar modelos de documentos', PERMISSAO.consultar)) return;
		res.json(await modelos.listar(req, req.query));
	} catch (erro) { responderErro(res, erro, 'carregar os modelos de documentos'); }
};

module.exports.filtros = (req, res) => filtrosModelo.catalogo(req, res);

/** GET /documento_modelo/tipos — tipos de documento e as permissões do usuário na tela. */
module.exports.tipos = async function (req, res) {
	const permissoes = {};
	for (const [k, c] of Object.entries(PERMISSAO)) permissoes[k] = !!(await helper.verificarPermissao(c, req.userId));
	res.json({ tipos: Object.entries(catalogo.TIPOS).map(([chave, t]) => ({ chave, nome: t.nome, modulo: t.modulo, desktop: t.desktop, sem_registro: !!t.semRegistro })), permissoes, supervisor: modelos.ehSupervisor(req) });
};

/** Dados fictícios do tipo (prévia sem registro e exemplos do painel), pelo provedor do tipo. */
function ficticioDoTipo(tipo, req, filial) {
	const provedor = { livro_fiscal: livroFiscal, recebimento: reciboRecebimento, producao }[catalogo.TIPOS[tipo].provedor];
	return provedor ? provedor.ficticio(req, filial) : venda.ficticio(tipo, req, filial);
}

/** Exemplos (dados fictícios formatados) de cada variável do tipo, para o painel do editor. */
async function exemplos(tipo) {
	const dados = await ficticioDoTipo(tipo);
	const vars = catalogo.variaveis(tipo);
	const saida = {};
	for (const v of Object.values(vars)) {
		if (v.tipo === 'imagem' || v.tipo === 'pagina') continue;
		let escopo = {};
		if (v.lista) {
			const l = catalogo.LISTAS[v.lista];
			// Lista filha (itens do check-list): a primeira linha da primeira linha do pai
			const pai = l.pai ? { [catalogo.LISTAS[l.pai].escopo]: catalogo.linhasDaLista(l.pai, dados)[0] || {} } : {};
			escopo = { [l.escopo]: catalogo.linhasDaLista(v.lista, dados, pai)[0] || {} };
		}
		const [grupo, campo] = v.fonte.split('.');
		const base = escopo[grupo] || dados[grupo] || {};
		saida[v.chave] = formatar(base[campo], v.tipo);
	}
	return saida;
}

/** GET /documento_modelo/catalogo/:tipo — variáveis por grupo (com exemplo), listas, blocos prontos, página e CSS. */
module.exports.catalogo = async function (req, res) {
	try {
		const tipo = String(req.params.tipo || '');
		if (!catalogo.TIPOS[tipo]) return res.status(404).json({ message: 'Tipo de documento não encontrado.' });
		res.json({
			tipo, nome: catalogo.TIPOS[tipo].nome, grupos: catalogo.grupos(tipo, await exemplos(tipo)), blocos: catalogo.blocos(tipo),
			listas: catalogo.listas(tipo), operadores: html.OPERADORES,
			pagina_padrao: motor.PAGINA_PADRAO, limites: motor.LIMITES, css: motor.css(motor.PAGINA_PADRAO),
		});
	} catch (erro) { responderErro(res, erro, 'carregar as variáveis'); }
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar modelos de documentos', PERMISSAO.consultar)) return;
		res.json(await modelos.detalhar(req, req.params.id));
	} catch (erro) { responderErro(res, erro, 'carregar o modelo de documento'); }
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'cadastrar modelos de documentos', PERMISSAO.novo)) return;
		// Importado do desktop: precisa também da 1034.06
		if (String((req.body || {}).origem) === 'desktop' && (await barrarSemPermissao(req, res, 'importar modelos do MaestriaTech desktop', PERMISSAO.importar))) return;
		const m = await modelos.incluir(req, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: m.id, acao: 'I', depois: paraLog(m), descricao: m.descricao });
		res.status(201).json(m);
	} catch (erro) { responderErro(res, erro, 'cadastrar o modelo de documento'); }
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'alterar modelos de documentos', PERMISSAO.alterar)) return;
		const { antes, depois } = await modelos.alterar(req, req.params.id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) { responderErro(res, erro, 'alterar o modelo de documento'); }
};

module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'excluir modelos de documentos', PERMISSAO.excluir)) return;
		const excluidos = await modelos.excluir(req, req.params.id);
		for (const m of excluidos) await auditoria.registrar(req, { ...LOG, registroId: m.id, acao: 'E', antes: paraLog(m), descricao: m.descricao });
		res.json({ message: excluidos.length === 1 ? `Modelo "${excluidos[0].descricao}" excluído.` : `${excluidos.length} modelos excluídos.` });
	} catch (erro) { responderErro(res, erro, 'excluir o(s) modelo(s) de documento'); }
};

/** POST /documento_modelo/:id/padrao */
module.exports.padrao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'definir o modelo padrão', PERMISSAO.padrao)) return;
		const { antes, depois, anteriores } = await modelos.definirPadrao(req, req.params.id);
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: { padrao: antes.padrao ? 'Sim' : 'Não' }, depois: { padrao: 'Sim' }, descricao: depois.descricao });
		for (const a of anteriores) await auditoria.registrar(req, { ...LOG, registroId: a.id, acao: 'A', antes: { padrao: 'Sim' }, depois: { padrao: 'Não' }, descricao: a.descricao });
		res.json({ message: `"${depois.descricao}" é agora o modelo padrão de ${depois.tipo_nome.toLowerCase()} (${depois.empresa_nome}).`, modelo: depois });
	} catch (erro) { responderErro(res, erro, 'definir o modelo padrão'); }
};

module.exports.versoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar modelos de documentos', PERMISSAO.consultar)) return;
		res.json(await modelos.versoes(req, req.params.id));
	} catch (erro) { responderErro(res, erro, 'carregar as versões do modelo'); }
};

module.exports.versao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar modelos de documentos', PERMISSAO.consultar)) return;
		res.json((await modelos.lerVersao(req, req.params.id, req.params.versao)).versao);
	} catch (erro) { responderErro(res, erro, 'carregar a versão do modelo'); }
};

/** POST /documento_modelo/:id/versoes/:versao/restaurar */
module.exports.restaurar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'alterar modelos de documentos', PERMISSAO.alterar)) return;
		const { antes, depois } = await modelos.restaurar(req, req.params.id, req.params.versao);
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.descricao} (restaurada a versão ${req.params.versao})` });
		res.json({ message: `Versão ${req.params.versao} restaurada: o modelo está agora na versão ${depois.versao}.`, modelo: depois });
	} catch (erro) { responderErro(res, erro, 'restaurar a versão do modelo'); }
};

/** GET /documento_modelo/desktop?tipo= — modelos HTML do desktop que podem ser importados. */
module.exports.desktop = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'importar modelos do MaestriaTech desktop', PERMISSAO.importar)) return;
		res.json({ data: await modelos.desktopLista(req, String(req.query.tipo || '')) });
	} catch (erro) { responderErro(res, erro, 'listar os modelos do MaestriaTech desktop'); }
};

/** GET /documento_modelo/desktop/:codigo — o modelo do desktop convertido (sem gravar). */
module.exports.desktopConverter = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'importar modelos do MaestriaTech desktop', PERMISSAO.importar)) return;
		res.json(await modelos.desktopConverter(req, req.params.codigo));
	} catch (erro) { responderErro(res, erro, 'converter o modelo do MaestriaTech desktop'); }
};

// ------------------------------------------------------------------------------------- dados e impressão

/** Dados do registro, o tipo do documento e a permissão de imprimir que vale para ele. */
async function dadosDoRegistro(req, registro, { frete = '', tipo: tipoPedido = '' } = {}) {
	if (tipoPedido === producao.TIPO) return { ...(await producao.carregar(req, registro)), tipo: producao.TIPO, impressao: { codigo: '424.04', mensagem: mensagemPpcp('424.04') } };
	const { dados, registro: r, completar } = await venda.carregar(req, registro, { frete });
	const tipo = venda.tipoDoRegistro(r);
	if (!tipo) throw new venda.ErroProvedor(422, `${r.entidade || 'Este registro'} ainda não tem modelo de documento no MaestriaTech (só orçamentos, pedidos, contratos, ordens de serviço e devoluções de venda).`);
	const finalizado = ['AI', 'AP', 'FP', 'FI', 'BM'].includes(r.situacao) || (r.situacao === 'CA' && !!r.data_pedido);
	// Fase de pedido (aprovado em diante): 019.08, como o desktop ('P'); OS, contrato e devolução seguem a fase do registro
	const pedido = tipo === 'pedido_venda' || (['contrato_venda', 'ordem_servico', 'devolucao_venda'].includes(tipo) && finalizado);
	return { dados, registro: r, tipo, completar, impressao: pedido ? { codigo: '019.08', caminho: CAMINHO_019 } : { codigo: '017.09', caminho: CAMINHO_017 } };
}

const titulo = (tipo, r) => `${catalogo.TIPOS[tipo].nome} ${r ? r.codigo : ''}`.trim();

/**
 * POST /documento_modelo/previa { tipo, conteudo, cabecalho, rodape, pagina, filial, registro?, frete? (CIF|FOB) } — o modelo em edição
 * montado com um registro real (escolhido na tela, com as permissões dele) ou com dados fictícios. 1034.01.
 */
module.exports.previa = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'consultar modelos de documentos', PERMISSAO.consultar)) return;
		const b = req.body || {};
		let tipo = String(b.tipo || '');
		if (!catalogo.TIPOS[tipo]) return res.status(422).json({ message: 'Escolha o tipo de documento.', erros: ['Escolha o tipo de documento.'] });
		let dados;
		let r = null;
		let completar = null;
		if (b.registro && catalogo.TIPOS[tipo].semRegistro) {
			return res.status(422).json({ message: `O ${catalogo.TIPOS[tipo].nome.toLowerCase()} não tem registro para escolher: a prévia usa dados de exemplo.`, erros: ['Prévia sem registro.'] });
		}
		if (b.registro) {
			const lido = await dadosDoRegistro(req, b.registro, { frete: b.frete, tipo });
			if (lido.tipo !== tipo) return res.status(422).json({ message: `O registro ${lido.registro.codigo} é um ${catalogo.TIPOS[lido.tipo].nome.toLowerCase()}: escolha um ${catalogo.TIPOS[tipo].nome.toLowerCase()}.` });
			({ dados, registro: r, completar } = lido);
		} else dados = await ficticioDoTipo(tipo, req, b.filial);
		const modelo = { conteudo: html.limpar(b.conteudo || ''), cabecalho: html.limpar(b.cabecalho || ''), rodape: html.limpar(b.rodape || ''), pagina: b.pagina };
		if (completar) await completar([modelo.conteudo, modelo.cabecalho, modelo.rodape].join(' '));
		const problemas = ['corpo', 'cabecalho', 'rodape'].flatMap((area) => motor.validar(modelo[area === 'corpo' ? 'conteudo' : area], tipo, { area }));
		const montado = motor.montar(modelo, tipo, dados, `Prévia - ${titulo(tipo, r)}`);
		res.json({ html: montado.html, orientacao: montado.orientacao, titulo: `Prévia - ${titulo(tipo, r)}`, avisos: problemas, ficticio: !r });
	} catch (erro) { responderErro(res, erro, 'montar a prévia'); }
};

/**
 * GET /documento_modelo/disponiveis?registro= (ou ?tipo=&filial=; na ordem de produção, ?tipo=ordem_producao&registro=) — modelos que o usuário pode usar no registro, o
 * padrão primeiro. Sem a 1034 (é a escolha do modelo na hora de imprimir).
 */
module.exports.disponiveis = async function (req, res) {
	try {
		let tipo = String(req.query.tipo || '');
		let filial = Number(req.query.filial) || 0;
		let r = null;
		if (req.query.registro && tipo === producao.TIPO) filial = (await producao.ordemVisivel(req, req.query.registro)).filial;
		else if (req.query.registro) {
			({ registro: r } = await venda.carregar(req, req.query.registro, { extras: false }));
			tipo = venda.tipoDoRegistro(r);
			filial = r.filial;
			if (!tipo) return res.json({ tipo: null, data: [], message: `${r.entidade || 'Este registro'} ainda não tem modelo de documento no MaestriaTech.` });
		}
		if (!catalogo.TIPOS[tipo]) return res.status(422).json({ message: 'Informe o registro ou o tipo de documento.' });
		const lista = await modelos.disponiveis(req, tipo, filial);
		res.json({ tipo, tipo_nome: catalogo.TIPOS[tipo].nome, previsao_viagem: (r && r.previsao_viagem) || null, data: lista.map((m) => ({ codigo: m.codigo, descricao: m.descricao, padrao: m.padrao, filial: m.filial, empresa_nome: m.empresa_nome })) });
	} catch (erro) { responderErro(res, erro, 'carregar os modelos disponíveis'); }
};

/**
 * POST /documento_modelo/render { registro, tipo? (ordem_producao), modelo?, frete? (CIF|FOB, com previsão de viagem) } — o documento pronto (HTML completo para o Dompdf) do registro,
 * com o modelo escolhido ou o padrão do tipo e da empresa. Para outras telas: impressão, e-mail, WhatsApp, assinatura.
 * Responde { html, titulo, nome_arquivo, orientacao, tipo, modelo: { codigo, descricao } }.
 */
module.exports.render = async function (req, res) {
	try {
		const b = { ...(req.query || {}), ...(req.body || {}) };
		if (!b.registro) return res.status(422).json({ message: 'Informe o registro (código do orçamento, pedido, contrato, ordem de serviço, devolução ou ordem de produção).', erros: ['Informe o registro.'] });
		// frete = CIF (junto com o produto) | FOB (separado): documento com previsão de viagem (chamado 51693)
		const { dados, registro: r, tipo, impressao, completar } = await dadosDoRegistro(req, b.registro, { frete: b.frete, tipo: String(b.tipo || '') });
		if (!(await helper.verificarPermissao(impressao.codigo, req.userId))) {
			return res.status(403).json({ message: impressao.mensagem || `Você não tem permissão para imprimir ${catalogo.TIPOS[tipo].nome.toLowerCase()}s.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${INICIO_CAMINHO} &gt; ${impressao.caminho}</small>`, permissao: impressao.codigo });
		}
		const emissao = tipo === producao.TIPO ? await emissaoOrdem.conferir(req, r.codigo) : null;
		if (emissao && emissao.negado) return res.status(403).json({ message: emissao.negado, permissao: '424.10' });
		const modelo = await modelos.escolher(req, tipo, r.filial, b.modelo);
		if (completar) await completar([modelo.conteudo, modelo.cabecalho, modelo.rodape].join(' '));
		const montado = motor.montar(modelo, tipo, dados, titulo(tipo, r));
		if (emissao) {
			await emissaoOrdem.registrar(req, r.codigo, `MaestriaTech - Ordem de produção (modelo ${modelo.descricao})`);
			await auditoria.registrar(req, {
				tabela: 'producoes', entidade: 'Ordem de produção', registroId: r.codigo, acao: 'A', antes: { impressao: '' }, depois: { impressao: `${emissao.reimpressao ? 'Reimpressa' : 'Impressa'} com o modelo "${modelo.descricao}"` },
				rotulos: { impressao: 'Impressão' },
			});
		}
		res.json({
			html: montado.html, orientacao: montado.orientacao, titulo: titulo(tipo, r), tipo,
			nome_arquivo: `${tipo.replace('_venda', '')}-${r.codigo}`, modelo: { codigo: modelo.codigo, descricao: modelo.descricao },
		});
	} catch (erro) { responderErro(res, erro, 'montar o documento'); }
};

module.exports._interno = { PERMISSAO, caminhoPermissao, paraLog, dadosDoRegistro };
