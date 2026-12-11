from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('notifications', '0005_fila_reenvio'),
    ]

    operations = [
        migrations.AddField(
            model_name='notificationeventconfig',
            name='audiences',
            field=models.JSONField(blank=True, default=list),
        ),
    ]
