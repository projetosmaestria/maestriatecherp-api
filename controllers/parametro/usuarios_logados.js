const permissao = require('../../utils/permissao_supervisor');
const auditoria = require('../../utils/auditoria');
const { inteiro } = require('../../utils/listagem_sql');
const servico = require('../../services/parametro/usuarios_logados');

/*
 * Parâmetros e Configurações > Usuários logados (065.01 para consultar; as ações são só de supervisor ou acesso restrito):
 *   GET    /usuarios_logados            acessos do SAX desktop, com o total e o limite de cada módulo
 *   DELETE /usuarios_logados            limpa os acessos e a última liberação de licença de cada empresa
 *   GET    /usuarios_logados/conexoes   conexões abertas nos bancos da empresa (o comando SQL só para supervisor)
 *   DELETE /usuarios_logados/conexoes   { ids: [...] } encerra as conexões
 */

const MAXIMO_CONEXOES = 200;

/** GET /usuarios_logados */
module.exports.index = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.USUARIOS_LOGADOS))) return;
		res.json(await servico.listar());
	} catch (erro) {
		console.error('Usuários logados:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os usuários logados agora.' });
	}
};

/** DELETE /usuarios_logados */
module.exports.limpar = async function (req, res) {
	try {
		if (!permissao.exigirSupervisor(req, res, 'limpar os acessos')) return;
		const removidos = await servico.limpar();
		await auditoria.registrar(req, {
			tabela: 'empresa_acesso', entidade: 'Acessos dos usuários', registroId: 0, acao: 'E', antes: removidos,
			rotulos: { acessos: 'Acessos removidos', liberacoes: 'Liberações de licença removidas' },
		});
		res.json({ ...removidos, message: 'Acessos limpos. No próximo login, o MaestriaTech desktop confere a licença de novo.' });
	} catch (erro) {
		console.error('Limpar os acessos dos usuários:', erro);
		res.status(500).json({ message: 'Não foi possível limpar os acessos agora. Nada foi removido.' });
	}
};

/** GET /usuarios_logados/conexoes */
module.exports.conexoes = async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao.USUARIOS_LOGADOS))) return;
		const supervisor = permissao.ehSupervisor(req);
		res.json({ conexoes: await servico.conexoes({ comComando: supervisor }), pode_encerrar: supervisor });
	} catch (erro) {
		console.error('Conexões do banco:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as conexões do banco agora.' });
	}
};

/** DELETE /usuarios_logados/conexoes */
module.exports.encerrar = async function (req, res) {
	try {
		if (!permissao.exigirSupervisor(req, res, 'encerrar conexões do banco')) return;
		const pedidas = (req.body || {}).ids;
		const ids = [...new Set((Array.isArray(pedidas) ? pedidas : []).map(inteiro).filter(Boolean))];
		if (!ids.length) return res.status(422).json({ message: 'Marque ao menos uma conexão para encerrar.' });
		if (ids.length > MAXIMO_CONEXOES) return res.status(422).json({ message: `Encerre até ${MAXIMO_CONEXOES} conexões por vez.` });
		const { encerradas, ignoradas } = await servico.encerrar(ids);
		if (encerradas.length) {
			await auditoria.registrar(req, {
				tabela: 'conexoes_banco', entidade: 'Conexões do banco', registroId: 0, acao: 'E',
				antes: { conexoes: encerradas.map((c) => `${c.id} (${c.computador}, ${c.banco})`).join('; ') }, rotulos: { conexoes: 'Conexões encerradas' },
			});
		}
		res.json({ encerradas: encerradas.length, ignoradas: ignoradas.length });
	} catch (erro) {
		console.error('Encerrar conexões do banco:', erro);
		res.status(500).json({ message: 'Não foi possível encerrar as conexões agora. Atualize a lista e tente de novo.' });
	}
};
