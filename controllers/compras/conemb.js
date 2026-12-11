const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/compras/conemb');
const { ErroTetoGastos } = require('../../services/financeiro/teto_gastos');

/*
 * Compras > Arquivos transportadora > Importação de arquivo CONEMB: lê o arquivo de conhecimentos de embarque da
 * transportadora e lança cada conhecimento como faturamento de entrada (conhecimento de transporte), com o contas a
 * pagar e o vínculo/coleta das notas transportadas. Só HTTP aqui; regras em services/compras/conemb.
 *
 * Permissão 466 - Importação do Arquivo CONEMB: .01 Acessar (a única que o desktop confere).
 */

const PERMISSAO = '466.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 466 - Importação do Arquivo CONEMB &gt; Marcar Acessar (466.01)';

const plural = (n, um, varios) => `${Number(n) || 0} ${Number(n) === 1 ? um : varios}`;

async function exigirPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para importar o arquivo CONEMB.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>` });
	return false;
}

function erroHttp(res, erro, padrao) {
	if (erro instanceof ErroTetoGastos) return res.status(403).json({ message: erro.mensagem, erros: erro.bloqueios });
	const conhecido = erro instanceof servico.ErroConemb;
	const status = conhecido && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
	if (status >= 500) console.error(padrao, erro && (erro.stack || erro.message || erro));
	return res.status(status).json({ message: status >= 500 ? padrao : erro.message, ...(conhecido && erro.detalhes ? erro.detalhes : {}) });
}

/** Arquivo enviado pela tela: { nome, conteudo (base64) }. */
function arquivoDoCorpo(req) {
	const b = req.body || {};
	const nome = String(b.nome || '').trim().slice(0, 150);
	const erros = [];
	if (!nome) erros.push('Escolha o arquivo CONEMB.');
	else if (/\.(pdf|xml|xlsx?|csv|zip|jpe?g|png|docx?)$/i.test(nome)) erros.push('O arquivo CONEMB é um texto (.txt).');
	const buffer = Buffer.from(String(b.conteudo || ''), 'base64');
	if (!buffer.length) erros.push('O arquivo está vazio.');
	if (erros.length) throw new servico.ErroConemb(422, erros.join('<br>'), { erros });
	return { nome, buffer };
}

/** GET /conemb/opcoes[?empresa=] */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.opcoes(req, req.query));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao carregar as opções da importação CONEMB.');
	}
};

/** GET /conemb/fornecedores?texto= */
module.exports.fornecedores = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.fornecedores(req.query));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao buscar os fornecedores.');
	}
};

/** GET /conemb/vendedores?texto= */
module.exports.vendedores = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.vendedores(req.query));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao buscar os colaboradores.');
	}
};

/** POST /conemb/previa — lê o arquivo e mostra o que será feito, sem gravar. */
module.exports.previa = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.previa(req, arquivoDoCorpo(req), req.body));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao ler o arquivo CONEMB.');
	}
};

/** POST /conemb/importar — lança os conhecimentos do arquivo numa transação. */
module.exports.importar = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		const arquivo = arquivoDoCorpo(req);
		const r = await servico.importar(req, arquivo, req.body);
		// Depois do commit: auditoria e log do desktop (falha neles não desfaz a importação)
		for (const i of r.importados) {
			await auditoria.registrar(req, {
				tabela: 'cad_nf', entidade: 'Conhecimento de transporte (CONEMB)', registroId: i.nf, acao: 'I', descricao: `${i.rotulo} - ${arquivo.nome}`,
				rotulos: { conhecimento: 'Conhecimento', emissao: 'Emissão', valor: 'Valor do frete', fornecedor: 'Fornecedor', parcelas: 'Parcelas', notas: 'Notas vinculadas' },
				depois: {
					conhecimento: i.rotulo, emissao: i.emissao, valor: i.valor, fornecedor: `${r.fornecedor.codigo} - ${r.fornecedor.nome}`,
					parcelas: i.parcelas.length, notas: i.notas.filter((x) => x.situacao === 'E').map((x) => x.numero).join(', '),
				},
			});
		}
		await auditoria.logDesktop(req, '5', `ARQUIVO CONEMB PROCESSADO: ${arquivo.nome} (${r.resumo.importados} IMPORTADOS, ${r.resumo.existentes} JA EXISTENTES)`);
		res.status(201).json({
			...r,
			message: `Arquivo processado: ${plural(r.resumo.importados, 'conhecimento importado', 'conhecimentos importados')}, ${plural(r.resumo.existentes, 'já lançado antes', 'já lançados antes')}.`,
		});
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao importar o arquivo CONEMB.');
	}
};
