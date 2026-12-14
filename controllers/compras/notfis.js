const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/compras/notfis');

/*
 * Compras > Arquivos transportadora > Geração do arquivo NOTFIS: arquivo das notas de saída para a transportadora
 * (PROCEDA 3.1 ou 5.0) e o histórico dos arquivos gerados. Só HTTP aqui; regras em services/compras/notfis.
 *
 * Permissão 694 - Arquivo NOTFIS: .01 Acessar (a única que o desktop tem; vale para gerar e excluir, como lá).
 */

const PERMISSAO = '694.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; Arquivos Transportadora &gt; 694 - Arquivo NOTFIS &gt; Marcar Acessar (694.01)';

const { dataBr } = servico.regras;

async function exigirPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para gerar o arquivo NOTFIS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>` });
	return false;
}

function erroHttp(res, erro, padrao) {
	const conhecido = erro instanceof servico.ErroNotfis;
	const status = conhecido && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
	if (status >= 500) console.error(padrao, erro && (erro.stack || erro.message || erro));
	return res.status(status).json({ message: status >= 500 ? padrao : erro.message, ...(conhecido && erro.detalhes ? erro.detalhes : {}) });
}

/** Handler com a permissão conferida e o erro padrão da rota. */
const rota = (padrao, trabalho) => async (req, res) => {
	try {
		if (!(await exigirPermissao(req, res))) return;
		await trabalho(req, res);
	} catch (erro) {
		erroHttp(res, erro, padrao);
	}
};

const idDaRota = (req) => {
	const id = servico.regras.inteiro(req.params.id);
	if (!id) throw new servico.ErroNotfis(422, 'Código do arquivo inválido.');
	return id;
};

const periodo = (p) => `${dataBr(p.data_inicial)} a ${dataBr(p.data_final)}`;

/** GET /notfis/opcoes */
module.exports.opcoes = rota('Erro ao carregar as opções do NOTFIS.', async (req, res) => {
	res.json(await servico.opcoes(req));
});

/** GET /notfis — histórico dos arquivos gerados. */
module.exports.historico = rota('Erro ao listar os arquivos NOTFIS.', async (req, res) => {
	res.json(await servico.historico(req, req.query));
});

/** GET /notfis/expedicoes */
module.exports.expedicoes = rota('Erro ao listar as expedições.', async (req, res) => {
	res.json(await servico.expedicoes(req, req.query));
});

/** POST /notfis/previa — notas que entram no arquivo, sem gravar. */
module.exports.previa = rota('Erro ao montar a prévia do NOTFIS.', async (req, res) => {
	res.json(await servico.previa(req, req.body || {}));
});

/** POST /notfis/gerar — gera o arquivo e grava o histórico. */
module.exports.gerar = rota('Erro ao gerar o arquivo NOTFIS.', async (req, res) => {
	const r = await servico.gerar(req, req.body || {});
	// Depois do commit: auditoria e o log do desktop, com o texto do btnGerarArqClick (falha neles não desfaz)
	if (r.id) {
		const depois = {
			arquivo: r.nome, versao: r.versao, sequencia: r.sequencia, transportadora: `${r.transportadora.codigo} - ${r.transportadora.razao}`,
			expedicao: r.expedicao ? r.expedicao.codigo : '', periodo: periodo(r.periodo), notas: r.resumo.notas, valor: r.resumo.total_nf,
		};
		await auditoria.registrar(req, {
			tabela: 'cad_notfis', entidade: 'Arquivo NOTFIS', registroId: r.id, acao: r.novo ? 'I' : 'A', descricao: r.nome,
			rotulos: { arquivo: 'Arquivo', versao: 'Versão', sequencia: 'Sequencial', transportadora: 'Transportadora', expedicao: 'Expedição', periodo: 'Período', notas: 'Notas', valor: 'Valor das notas' },
			antes: r.antes ? { arquivo: r.antes.nome_arquivo, versao: r.antes.versao, sequencia: r.antes.sequencia, periodo: periodo(r.antes) } : undefined,
			depois,
		});
	}
	await auditoria.logDesktop(req, r.novo ? '1' : '2', `ARQUIVO NOTFIS ${r.novo ? '' : `Cód: ${r.id} `}Período ${periodo(r.periodo)}`);
	const { antes, ...resposta } = r;
	res.status(r.novo ? 201 : 200).json({
		...resposta,
		message: `Arquivo ${r.nome} gerado com ${r.resumo.notas} nota(s).${r.historico_gravado ? '' : ' O histórico do NOTFIS ainda não existe neste banco: o arquivo não ficou guardado.'}`,
	});
});

/** GET /notfis/:id/arquivo — o arquivo guardado, para baixar de novo. */
module.exports.baixar = rota('Erro ao baixar o arquivo NOTFIS.', async (req, res) => {
	res.json(await servico.baixar(req, idDaRota(req)));
});

/** DELETE /notfis/:id */
module.exports.excluir = rota('Erro ao excluir o arquivo NOTFIS.', async (req, res) => {
	const r = await servico.excluir(req, idDaRota(req));
	await auditoria.registrar(req, {
		tabela: 'cad_notfis', entidade: 'Arquivo NOTFIS', registroId: r.id, acao: 'E', descricao: r.nome_arquivo,
		rotulos: { arquivo: 'Arquivo', sequencia: 'Sequencial', periodo: 'Período' },
		antes: { arquivo: r.nome_arquivo, sequencia: r.sequencia, periodo: periodo(r) },
	});
	await auditoria.logDesktop(req, '3', `ARQUIVO NOTFIS Cód: ${r.id}`);
	res.json({ id: r.id, message: `Arquivo NOTFIS ${r.id} excluído do histórico.` });
});
