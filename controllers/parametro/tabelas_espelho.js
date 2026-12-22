const permissao = require('../../utils/permissao_supervisor');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/parametro/tabelas_espelho');

/*
 * Parâmetros e Configurações > Atualizar tabelas espelho (permissão 715.01, a do desktop):
 *   GET  /tabelas_espelho   o que falta para cada tabela espelho do SPED ficar com a estrutura da origem (só lê)
 *   POST /tabelas_espelho   atualiza e devolve o resultado de cada tabela
 */

const NOMES = { CRIAR_TABELA: 'tabela criada', ADICIONAR_COLUNA: 'coluna incluída', ALTERAR_COLUNA: 'tipo alterado', REMOVER_COLUNA: 'coluna retirada', CRIAR_CHAVE: 'chave primária criada' };
// O SQL montado fica só na API
const semComandos = ({ comandos, ...tabela }) => tabela;

/** GET /tabelas_espelho */
module.exports.index = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.TABELAS_ESPELHO))) return;
		res.json({ tabelas: (await servico.planejar()).map(semComandos) });
	} catch (erro) {
		console.error('Conferir as tabelas espelho:', erro);
		res.status(500).json({ message: 'Não foi possível conferir as tabelas espelho agora.' });
	}
};

function paraLog(resultado) {
	return Object.fromEntries(resultado.map((t) => [t.tabela, [
		t.acoes.map((a) => [a.coluna, NOMES[a.acao]].filter(Boolean).join(': ')).join('; '),
		t.erro ? `ERRO: ${t.erro}` : '',
	].filter(Boolean).join(' | ')]));
}

/** POST /tabelas_espelho */
module.exports.atualizar = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.TABELAS_ESPELHO))) return;
		const resultado = await servico.atualizar();
		if (resultado.length) {
			await auditoria.registrar(req, {
				tabela: 'tabelas_espelho', entidade: 'Tabelas espelho', registroId: 0, acao: 'A', antes: {}, depois: paraLog(resultado),
				rotulos: Object.fromEntries(resultado.map((t) => [t.tabela, t.nome])),
			});
		}
		res.json({ resultado: resultado.map(semComandos), falhas: resultado.filter((t) => t.erro).length, tabelas: (await servico.planejar()).map(semComandos) });
	} catch (erro) {
		if (erro instanceof servico.ErroEspelho) return res.status(erro.status).json({ message: erro.message });
		console.error('Atualizar as tabelas espelho:', erro);
		res.status(500).json({ message: 'Não foi possível atualizar as tabelas espelho agora. Consulte de novo para ver o que ficou pendente.' });
	}
};
