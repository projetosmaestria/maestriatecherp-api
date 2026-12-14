const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/compras/doccob');
const { ErroTetoGastos } = require('../../services/financeiro/teto_gastos');

/*
 * Compras > Arquivos transportadora > Importação de arquivo DOCCOB: lê o arquivo de cobrança da transportadora e lança
 * cada documento de cobrança como conta a pagar. Só HTTP aqui; regras em services/compras/doccob.
 *
 * Permissão 491 - Arquivo DOCCOB: .01 Acessar (a única que o desktop confere).
 */

const PERMISSAO = '491.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; Arquivos Transportadora &gt; 491 - Arquivo DOCCOB &gt; Marcar Acessar (491.01)';

const plural = (n, um, varios) => `${Number(n) || 0} ${Number(n) === 1 ? um : varios}`;

async function exigirPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para importar o arquivo DOCCOB.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>` });
	return false;
}

function erroHttp(res, erro, padrao) {
	if (erro instanceof ErroTetoGastos) return res.status(403).json({ message: erro.mensagem, erros: erro.bloqueios });
	const conhecido = erro instanceof servico.ErroDoccob;
	const status = conhecido && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
	if (status >= 500) console.error(padrao, erro && (erro.stack || erro.message || erro));
	return res.status(status).json({ message: status >= 500 ? padrao : erro.message, ...(conhecido && erro.detalhes ? erro.detalhes : {}) });
}

/** Arquivo enviado pela tela: { nome, conteudo (base64) }. */
function arquivoDoCorpo(req) {
	const b = req.body || {};
	const nome = String(b.nome || '').trim().slice(0, 150);
	const erros = [];
	if (!nome) erros.push('Escolha o arquivo DOCCOB.');
	else if (/\.(pdf|xml|xlsx?|csv|zip|jpe?g|png|docx?)$/i.test(nome)) erros.push('O arquivo DOCCOB é um texto (.txt).');
	const buffer = Buffer.from(String(b.conteudo || ''), 'base64');
	if (!buffer.length) erros.push('O arquivo está vazio.');
	if (erros.length) throw new servico.ErroDoccob(422, erros.join('<br>'), { erros });
	return { nome, buffer };
}

/** GET /doccob/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.opcoes(req));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao carregar as opções da importação DOCCOB.');
	}
};

/** POST /doccob/previa — lê o arquivo e mostra o que será lançado, sem gravar. */
module.exports.previa = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		res.json(await servico.previa(req, arquivoDoCorpo(req), req.body));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao ler o arquivo DOCCOB.');
	}
};

/** POST /doccob/importar — lança os documentos de cobrança do arquivo como contas a pagar, numa transação. */
module.exports.importar = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		const arquivo = arquivoDoCorpo(req);
		const r = await servico.importar(req, arquivo, req.body);
		// Depois do commit: auditoria e o log do desktop, com o mesmo texto do GravarContasAPagar (falha neles não desfaz)
		for (const i of r.importados) {
			await auditoria.registrar(req, {
				tabela: 'ct_pagar', entidade: 'Conta a pagar (DOCCOB)', registroId: i.codigo, acao: 'I', descricao: `${i.documento} - ${arquivo.nome}`,
				rotulos: { documento: 'Documento', fornecedor: 'Transportadora', valor: 'Valor', vencimento: 'Vencimento', conhecimentos: 'Conhecimentos' },
				depois: { documento: i.documento, fornecedor: `${r.fornecedor.codigo} - ${r.fornecedor.nome}`, valor: i.valor, vencimento: i.vencimento, conhecimentos: i.conhecimentos },
			});
			await auditoria.logDesktop(req, '1', `CONTA A PAGAR - Cód.: ${i.codigo}, Documento: ${i.documento}, Valor: ${servico.regras.moeda(i.valor)}, ${i.historico}`);
		}
		res.status(201).json({
			...r,
			message: `Arquivo processado: ${plural(r.resumo.importados, 'conta a pagar lançada', 'contas a pagar lançadas')}${r.resumo.ignorados ? `, ${plural(r.resumo.ignorados, 'documento não lançado', 'documentos não lançados')}` : ''}.`,
		});
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao importar o arquivo DOCCOB.');
	}
};
